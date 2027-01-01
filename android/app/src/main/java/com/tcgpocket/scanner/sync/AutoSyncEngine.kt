package com.tcgpocket.scanner.sync

import android.graphics.Bitmap
import com.tcgpocket.scanner.data.CardAmountUpdate
import com.tcgpocket.scanner.data.CollectionEntry
import com.tcgpocket.scanner.data.SessionStore
import com.tcgpocket.scanner.data.SupabaseClient
import com.tcgpocket.scanner.debug.CardDebugEntry
import com.tcgpocket.scanner.debug.DebugRecorder
import com.tcgpocket.scanner.vision.CardCandidate
import com.tcgpocket.scanner.vision.CardMatch
import com.tcgpocket.scanner.vision.DigitResult
import com.tcgpocket.scanner.vision.ScanLayout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

data class SyncDiffItem(
    val internalId: Int,
    val cardId: String,
    val name: String,
    val previousCount: Int,
    val newCount: Int,
    val previousCollected: Boolean,
    val layout: ScanLayout,
    val timestampMs: Long = System.currentTimeMillis(),
)

data class AmbiguousItem(
    val id: String,
    val candidates: List<CardMatch>,
    val count: Int,
    val rawOcr: String,
    val layout: ScanLayout,
    val capturedImagePath: String? = null,
    val existingCounts: Map<Int, Int> = emptyMap(),
)

enum class PillScanPhase {
    IDLE,
    MOVING,
    SCANNING,
    PAGE_DONE,
}

data class ScannerUiState(
    val isOverlayRunning: Boolean = false,
    val isScanningPaused: Boolean = false,
    val scanPhase: PillScanPhase = PillScanPhase.IDLE,
    val activeProfileLabel: String = "Main",
    val collectionCount: Int = 0,
    val isSyncing: Boolean = false,
    val lastError: String? = null,
    val lastToast: String? = null,
    val lastToastTimeMs: Long = 0L,
    val recentDiffs: List<SyncDiffItem> = emptyList(),
    val ambiguousQueue: List<AmbiguousItem> = emptyList(),
    val catalogHashCount: Int = 0,
    val framesScanned: Int = 0,
    val cardsObserved: Int = 0,
)

/**
 * Coordinates automatic minimal-input syncing across all 4 layouts:
 * - Confident updates (`margin >= 0.05` on Pack/Wonder/Binder, `count >= 1`) auto-save immediately.
 * - Binder mode requires 2 consecutive identical readings per card to prevent mid-fade OCR glitches
 *   (e.g. `11 -> 1` on `frame_048.jpg`).
 * - Low-margin cards (`margin < 0.04`) are queued for 1-tap resolution instead of auto-writing.
 * - Last auto-save batch supports instant Undo.
 */
class AutoSyncEngine(
    private val sessionStore: SessionStore,
    private val supabase: SupabaseClient,
    private val debugRecorder: DebugRecorder,
    private val cacheDir: File? = null,
) {
    private val ambiguousDir: File? = cacheDir?.let { File(it, "ambiguous") }
    private val writeScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    init {
        runCatching { ambiguousDir?.deleteRecursively() }
    }
    private val _state = MutableStateFlow(
        ScannerUiState(activeProfileLabel = if (sessionStore.isAltProfile) "Alt" else "Main"),
    )
    val state: StateFlow<ScannerUiState> = _state.asStateFlow()

    @Volatile
    private var collection: MutableMap<Int, CollectionEntry> = HashMap()
    private var loadedProfileEmail: String? = null

    // Last reading per internalId for 2-frame binder stability confirmation
    private val pendingBinderCounts = HashMap<Int, Int>()
    private var lastSavedBatch: Pair<String, List<SyncDiffItem>>? = null
    private val ambiguousSeenKeys = HashSet<String>()

    fun updateCatalogCount(count: Int) {
        _state.update { it.copy(catalogHashCount = count) }
    }

    fun setScanPhase(phase: PillScanPhase) {
        if (_state.value.scanPhase != phase) {
            _state.update { it.copy(scanPhase = phase) }
        }
    }

    fun setOverlayRunning(running: Boolean) {
        _state.update {
            it.copy(
                isOverlayRunning = running,
                isScanningPaused = if (!running) false else it.isScanningPaused,
                scanPhase = if (running) PillScanPhase.MOVING else PillScanPhase.IDLE,
            )
        }
        if (running) {
            pendingBinderCounts.clear()
        }
    }

    fun togglePaused(): Boolean {
        var nowPaused = false
        _state.update {
            nowPaused = !it.isScanningPaused
            it.copy(isScanningPaused = nowPaused)
        }
        return nowPaused
    }

    suspend fun refreshCollection(force: Boolean = false): Result<Int> {
        val profileEmail = sessionStore.activeProfileEmail() ?: return Result.failure(IllegalStateException("Not signed in"))
        if (!force && loadedProfileEmail == profileEmail && collection.isNotEmpty()) {
            return Result.success(collection.size)
        }
        _state.update {
            it.copy(
                isSyncing = true,
                lastError = null,
                activeProfileLabel = if (sessionStore.isAltProfile) "Alt" else "Main",
            )
        }
        return runCatching {
            val fetched = supabase.fetchCollection(profileEmail)
            collection = fetched
            loadedProfileEmail = profileEmail
            pendingBinderCounts.clear()
            ambiguousSeenKeys.clear()
            _state.update {
                it.copy(
                    isSyncing = false,
                    collectionCount = fetched.size,
                    activeProfileLabel = if (sessionStore.isAltProfile) "Alt" else "Main",
                    ambiguousQueue = emptyList(),
                )
            }
            fetched.size
        }.onFailure { err ->
            _state.update { it.copy(isSyncing = false, lastError = err.message) }
        }
    }

    /**
     * Processes one recognized frame and returns `true` if every non-occluded card
     * is settled/confirmed (safe to mark this stationary page as `PAGE_DONE`).
     */
    suspend fun processRecognizedFrame(
        argb: IntArray,
        width: Int,
        height: Int,
        layout: ScanLayout,
        elapsedMs: Long,
        recognized: List<Pair<CardCandidate, DigitResult>>,
    ): Boolean {
        val profileEmail = sessionStore.activeProfileEmail() ?: return false
        if (loadedProfileEmail != profileEmail) {
            refreshCollection(force = false)
        }

        val toSave = ArrayList<SyncDiffItem>()
        val debugEntries = ArrayList<CardDebugEntry>(recognized.size)
        var anyFlagged = false
        var anyPendingOrTransientOcr = false

        for ((cand, digitRes) in recognized) {
            val count = digitRes.count
            val rawOcr = digitRes.rawDebug
            val top = cand.topMatches.first()
            var action = "unchanged"
            var flagged = false

            if (cand.occludedSortBtn && layout == ScanLayout.BINDER) {
                action = "skipped_sort_btn"
            } else if (cand.occludedUi && layout == ScanLayout.BINDER && (count == null || top.margin < AMBIGUOUS_MARGIN_THRESHOLD)) {
                action = "skipped_ui_occluded"
            } else if (count == null) {
                action = "ocr_failed"
                flagged = true
                anyPendingOrTransientOcr = true
            } else if (layout == ScanLayout.WONDER_FEED && count == 0) {
                action = "ignored_feed_zero"
            } else if (top.similarity < MIN_AMBIGUOUS_SIMILARITY) {
                action = "low_sim_ignored"
            } else if (top.margin < AMBIGUOUS_MARGIN_THRESHOLD) {
                flagged = true
                action = "queued_ambiguous"
                val key = "${top.internalId}:$count:${layout.wireName}"
                if (ambiguousSeenKeys.add(key)) {
                    val itemId = "${System.currentTimeMillis()}_${top.internalId}"
                    val top2 = cand.topMatches.take(2)
                    val cropPath = saveAmbiguousCrop(itemId, cand)
                    val ownedMap = top2.associate { it.internalId to (collection[it.internalId]?.amountOwned ?: 0) }
                    val item = AmbiguousItem(
                        id = itemId,
                        candidates = top2,
                        count = count,
                        rawOcr = rawOcr,
                        layout = layout,
                        capturedImagePath = cropPath,
                        existingCounts = ownedMap,
                    )
                    _state.update { it.copy(ambiguousQueue = it.ambiguousQueue + item) }
                }
            } else if (top.margin >= AUTO_SAVE_MARGIN_THRESHOLD && count >= 1) {
                val existing = collection[top.internalId]
                val prevCount = existing?.amountOwned ?: 0
                if (count != prevCount) {
                    val highConfDigit = digitRes.minScore >= HIGH_CONF_DIGIT_SCORE && digitRes.minMargin >= HIGH_CONF_DIGIT_MARGIN
                    val confirmed = if (layout == ScanLayout.BINDER && !highConfDigit) {
                        val prevSeen = pendingBinderCounts[top.internalId]
                        if (prevSeen == count) {
                            pendingBinderCounts.remove(top.internalId)
                            true
                        } else {
                            pendingBinderCounts[top.internalId] = count
                            false
                        }
                    } else {
                        pendingBinderCounts.remove(top.internalId)
                        true
                    }
                    if (confirmed) {
                        toSave.add(
                            SyncDiffItem(
                                internalId = top.internalId,
                                cardId = top.cardId,
                                name = top.name,
                                previousCount = prevCount,
                                newCount = count,
                                previousCollected = existing?.collected ?: false,
                                layout = layout,
                            ),
                        )
                        action = "auto_saved"
                    } else {
                        action = "awaiting_confirm_frame"
                        anyPendingOrTransientOcr = true
                    }
                } else {
                    pendingBinderCounts.remove(top.internalId)
                }
            } else {
                action = "mid_margin_skipped"
                flagged = true
            }

            if (flagged) anyFlagged = true
            debugEntries.add(CardDebugEntry(cand, count, rawOcr, action, flagged))
        }

        // Deduplicate same-frame duplicate pulls (e.g. two Wimpods in one Wonder Pick)
        val deduped = toSave.distinctBy { it.internalId }
        if (deduped.isNotEmpty()) {
            enqueuePersistDiffs(profileEmail, deduped)
        }

        debugRecorder.recordFrame(argb, width, height, layout, elapsedMs, debugEntries, anyFlagged)
        _state.update {
            it.copy(
                framesScanned = it.framesScanned + 1,
                cardsObserved = it.cardsObserved + recognized.size,
            )
        }
        return recognized.isNotEmpty() && !anyPendingOrTransientOcr
    }

    /** Optimistically update UI/cache immediately and write to Supabase on a serialized IO thread. */
    private fun enqueuePersistDiffs(profileEmail: String, diffs: List<SyncDiffItem>) {
        val snapshot = diffs.associate { it.internalId to collection[it.internalId] }
        for (d in diffs) {
            val prev = collection[d.internalId]
            collection[d.internalId] = CollectionEntry(
                internalId = d.internalId,
                amountOwned = d.newCount,
                amountWanted = prev?.amountWanted,
                collected = true,
            )
        }
        lastSavedBatch = profileEmail to diffs
        val toast = if (diffs.size == 1) {
            val d = diffs.first()
            "✓ ${d.name} ${d.previousCount}→${d.newCount}"
        } else {
            "✓ Synced ${diffs.size} cards"
        }
        _state.update {
            it.copy(
                isSyncing = true,
                lastError = null,
                collectionCount = collection.size,
                lastToast = toast,
                lastToastTimeMs = System.currentTimeMillis(),
                recentDiffs = (diffs + it.recentDiffs).take(40),
            )
        }

        val updates = diffs.map { CardAmountUpdate(it.internalId, it.newCount, collected = true) }
        writeScope.launch {
            runCatching {
                supabase.upsertCards(profileEmail, updates, snapshot.mapValues { it.value ?: CollectionEntry(it.key, 0, null, false) })
                _state.update { it.copy(isSyncing = false) }
            }.onFailure { err ->
                // Roll back optimistic cache entry if Supabase upsert failed
                for (d in diffs) {
                    val prev = snapshot[d.internalId]
                    if (prev != null) collection[d.internalId] = prev else collection.remove(d.internalId)
                }
                _state.update { it.copy(isSyncing = false, lastError = err.message) }
            }
        }
    }

    suspend fun undoLastBatch(): Boolean {
        val (profileEmail, batch) = lastSavedBatch ?: return false
        lastSavedBatch = null
        val restore = batch.map { CardAmountUpdate(it.internalId, it.previousCount, it.previousCollected) }
        return runCatching {
            supabase.upsertCards(profileEmail, restore, collection)
            for (d in batch) {
                val prev = collection[d.internalId]
                collection[d.internalId] = CollectionEntry(
                    internalId = d.internalId,
                    amountOwned = d.previousCount,
                    amountWanted = prev?.amountWanted,
                    collected = d.previousCollected,
                )
            }
            val idsUndone = batch.map { it.internalId }.toSet()
            _state.update {
                it.copy(
                    lastToast = "Undid ${batch.size} card(s)",
                    lastToastTimeMs = System.currentTimeMillis(),
                    recentDiffs = it.recentDiffs.filterNot { item -> item.internalId in idsUndone && batch.any { b -> b.timestampMs == item.timestampMs } },
                )
            }
            debugRecorder.recordEvent(
                "undone",
                JSONObject().put("count", batch.size).put("cards", batch.joinToString(",") { "${it.cardId}:${it.newCount}->${it.previousCount}" }),
            )
            true
        }.getOrElse { err ->
            _state.update { it.copy(lastError = err.message) }
            false
        }
    }

    suspend fun resolveAmbiguous(item: AmbiguousItem, chosen: CardMatch) {
        val profileEmail = sessionStore.activeProfileEmail() ?: return
        val existing = collection[chosen.internalId]
        val diff = SyncDiffItem(
            internalId = chosen.internalId,
            cardId = chosen.cardId,
            name = chosen.name,
            previousCount = existing?.amountOwned ?: 0,
            newCount = item.count,
            previousCollected = existing?.collected ?: false,
            layout = item.layout,
        )
        enqueuePersistDiffs(profileEmail, listOf(diff))
        deleteAmbiguousCrop(item)
        _state.update { it.copy(ambiguousQueue = it.ambiguousQueue.filterNot { q -> q.id == item.id }) }
        debugRecorder.recordEvent(
            "user_corrected",
            JSONObject()
                .put("chosen_card_id", chosen.cardId)
                .put("internal_id", chosen.internalId)
                .put("count", item.count)
                .put("layout", item.layout.wireName),
        )
    }

    fun dismissAmbiguous(item: AmbiguousItem) {
        deleteAmbiguousCrop(item)
        _state.update { it.copy(ambiguousQueue = it.ambiguousQueue.filterNot { q -> q.id == item.id }) }
    }

    fun dismissAllAmbiguous() {
        _state.value.ambiguousQueue.forEach { deleteAmbiguousCrop(it) }
        _state.update { it.copy(ambiguousQueue = emptyList()) }
    }

    fun clearOnLogout() {
        collection = HashMap()
        loadedProfileEmail = null
        pendingBinderCounts.clear()
        ambiguousSeenKeys.clear()
        lastSavedBatch = null
        runCatching { ambiguousDir?.deleteRecursively() }
        _state.update {
            ScannerUiState(
                activeProfileLabel = if (sessionStore.isAltProfile) "Alt" else "Main",
                catalogHashCount = it.catalogHashCount,
            )
        }
    }

    private fun saveAmbiguousCrop(itemId: String, cand: CardCandidate): String? {
        val dir = ambiguousDir ?: return null
        val safeName = itemId.replace(Regex("[^A-Za-z0-9_-]"), "_")
        if (safeName.isBlank()) return null
        return runCatching {
            dir.mkdirs()
            val outFile = File(dir, "$safeName.jpg")
            val bmp = Bitmap.createBitmap(cand.croppedArgb, cand.cropW, cand.cropH, Bitmap.Config.ARGB_8888)
            FileOutputStream(outFile).use { fos ->
                bmp.compress(Bitmap.CompressFormat.JPEG, 85, fos)
            }
            bmp.recycle()
            outFile.absolutePath
        }.getOrNull()
    }

    private fun deleteAmbiguousCrop(item: AmbiguousItem) {
        item.capturedImagePath?.let { path -> runCatching { File(path).delete() } }
    }

    fun clearToast() {
        _state.update { it.copy(lastToast = null) }
    }

    companion object {
        const val AUTO_SAVE_MARGIN_THRESHOLD = 0.04f
        const val AMBIGUOUS_MARGIN_THRESHOLD = 0.04f
        const val MIN_AMBIGUOUS_SIMILARITY = 0.70f
        const val HIGH_CONF_DIGIT_SCORE = 0.88f
        const val HIGH_CONF_DIGIT_MARGIN = 0.20f
    }
}
