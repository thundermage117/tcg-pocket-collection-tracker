package com.tcgpocket.scanner.debug

import android.content.Context
import android.graphics.Bitmap
import com.tcgpocket.scanner.data.DebugCaptureMode
import com.tcgpocket.scanner.data.SessionStore
import com.tcgpocket.scanner.vision.CardCandidate
import com.tcgpocket.scanner.vision.ScanLayout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * Local toggleable debug capture for debugging edge cases from real phone scans.
 *
 * Stored under app-scoped `getExternalFilesDir("debug_sessions")/<sessionId>/`
 * (no extra storage permissions needed; pull with `adb pull`).
 * Auto-prunes older sessions past 10 sessions or 100 MB.
 */
class DebugRecorder(
    private val context: Context,
    private val sessionStore: SessionStore,
) {
    private var currentSessionDir: File? = null
    private var frameCounter = 0
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val pendingWrites = AtomicInteger(0)

    val rootDir: File
        get() = File(context.getExternalFilesDir(null), "debug_sessions").apply {
            mkdirs()
            runCatching {
                val nomedia = File(this, ".nomedia")
                if (!nomedia.exists()) nomedia.createNewFile()
            }
        }

    val pullPathHint: String
        get() = "/sdcard/Android/data/${context.packageName}/files/debug_sessions/"

    @Synchronized
    fun startSession() {
        if (sessionStore.debugMode == DebugCaptureMode.OFF) {
            currentSessionDir = null
            return
        }
        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
        currentSessionDir = File(rootDir, stamp).apply { mkdirs() }
        frameCounter = 0
        pruneIfNeeded()
    }

    fun recordFrame(
        argb: IntArray,
        width: Int,
        height: Int,
        layout: ScanLayout,
        elapsedMs: Long,
        entries: List<CardDebugEntry>,
        hasFlagged: Boolean,
    ) {
        val mode = sessionStore.debugMode
        if (mode == DebugCaptureMode.OFF) return
        val dir = synchronized(this) {
            currentSessionDir ?: run {
                startSession()
                currentSessionDir
            }
        } ?: return

        val wantImages = (mode == DebugCaptureMode.ALL_SETTLED) || (mode == DebugCaptureMode.FLAGGED_ONLY && hasFlagged)
        val saveImages = wantImages && pendingWrites.get() < 2
        val frameId = synchronized(this) { "frame_${(++frameCounter).toString().padStart(4, '0')}" }
        val argbCopy = if (saveImages) argb.copyOf() else null

        pendingWrites.incrementAndGet()
        ioScope.launch {
            try {
                writeFrameSync(dir, frameId, argbCopy, width, height, layout, elapsedMs, entries, saveImages)
            } finally {
                pendingWrites.decrementAndGet()
            }
        }
    }

    private fun writeFrameSync(
        dir: File,
        frameId: String,
        argb: IntArray?,
        width: Int,
        height: Int,
        layout: ScanLayout,
        elapsedMs: Long,
        entries: List<CardDebugEntry>,
        saveImages: Boolean,
    ) {
        var frameFileName: String? = null
        if (saveImages && argb != null) {
            frameFileName = "$frameId.jpg"
            runCatching {
                val bmp = Bitmap.createBitmap(argb, width, height, Bitmap.Config.ARGB_8888)
                FileOutputStream(File(dir, frameFileName)).use { fos ->
                    bmp.compress(Bitmap.CompressFormat.JPEG, 80, fos)
                }
                bmp.recycle()
            }
        }

        // Save tiny badge PNGs for failed/flagged OCR or low-margin candidates
        val cardsJson = JSONArray()
        entries.forEachIndexed { idx, e ->
            var badgeFile: String? = null
            if (e.flagged && saveImages && argb != null) {
                badgeFile = "${frameId}_c${idx}_badge.png"
                runCatching {
                    val cropW = (e.candidate.badge.x2 - e.candidate.badge.x1).coerceAtLeast(1)
                    val cropH = (e.candidate.badge.y2 - e.candidate.badge.y1).coerceAtLeast(1)
                    val bx = e.candidate.badge.x1.coerceIn(0, width - cropW)
                    val by = e.candidate.badge.y1.coerceIn(0, height - cropH)
                    val pixels = IntArray(cropW * cropH)
                    for (y in 0 until cropH) {
                        System.arraycopy(argb, (by + y) * width + bx, pixels, y * cropW, cropW)
                    }
                    val bmp = Bitmap.createBitmap(pixels, cropW, cropH, Bitmap.Config.ARGB_8888)
                    FileOutputStream(File(dir, badgeFile)).use { fos ->
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)
                    }
                    bmp.recycle()
                }
            }
            val topArr = JSONArray()
            for (m in e.candidate.topMatches) {
                topArr.put(
                    JSONObject()
                        .put("internal_id", m.internalId)
                        .put("card_id", m.cardId)
                        .put("name", m.name)
                        .put("sim", m.similarity.toDouble())
                        .put("margin", m.margin.toDouble()),
                )
            }
            cardsJson.put(
                JSONObject()
                    .put("bbox", JSONArray(listOf(e.candidate.x1, e.candidate.y1, e.candidate.x2, e.candidate.y2)))
                    .put("count", e.count ?: JSONObject.NULL)
                    .put("raw_ocr", e.rawOcr)
                    .put("action", e.action)
                    .put("occluded_sort_btn", e.candidate.occludedSortBtn)
                    .put("badge_file", badgeFile ?: JSONObject.NULL)
                    .put("top_matches", topArr),
            )
        }

        val line = JSONObject()
            .put("ts", System.currentTimeMillis())
            .put("frame", frameId)
            .put("layout", layout.wireName)
            .put("elapsed_ms", elapsedMs)
            .put("image", frameFileName ?: JSONObject.NULL)
            .put("cards", cardsJson)
            .toString()

        runCatching {
            File(dir, "session.jsonl").appendText(line + "\n")
        }
        pruneIfNeeded()
    }

    @Synchronized
    fun recordEvent(event: String, details: JSONObject) {
        if (sessionStore.debugMode == DebugCaptureMode.OFF) return
        val dir = currentSessionDir ?: return
        val line = JSONObject()
            .put("ts", System.currentTimeMillis())
            .put("event", event)
            .put("details", details)
            .toString()
        runCatching {
            File(dir, "session.jsonl").appendText(line + "\n")
        }
    }

    fun totalBytes(): Long {
        if (!rootDir.exists()) return 0L
        return rootDir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }

    fun clearAll() {
        runCatching {
            rootDir.deleteRecursively()
            rootDir.mkdirs()
        }
        currentSessionDir = null
    }

    private fun pruneIfNeeded() {
        val sessions = rootDir.listFiles()?.filter { it.isDirectory }?.sortedBy { it.name }.orEmpty().toMutableList()
        while (sessions.size > MAX_SESSIONS) {
            sessions.removeAt(0).deleteRecursively()
        }
        while (totalBytes() > MAX_TOTAL_BYTES && sessions.size > 1) {
            sessions.removeAt(0).deleteRecursively()
        }
    }

    companion object {
        private const val MAX_SESSIONS = 10
        private const val MAX_TOTAL_BYTES = 100L * 1024L * 1024L
    }
}

data class CardDebugEntry(
    val candidate: CardCandidate,
    val count: Int?,
    val rawOcr: String,
    val action: String,
    val flagged: Boolean,
)
