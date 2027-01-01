package com.tcgpocket.scanner

import android.app.Application
import com.tcgpocket.scanner.data.SessionStore
import com.tcgpocket.scanner.data.SupabaseClient
import com.tcgpocket.scanner.debug.DebugRecorder
import com.tcgpocket.scanner.sync.AutoSyncEngine
import com.tcgpocket.scanner.vision.CardCatalog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

class ScannerApp : Application() {
    lateinit var sessionStore: SessionStore
        private set
    lateinit var supabaseClient: SupabaseClient
        private set
    lateinit var debugRecorder: DebugRecorder
        private set
    lateinit var syncEngine: AutoSyncEngine
        private set

    @Volatile
    private var cachedCatalog: CardCatalog? = null

    override fun onCreate() {
        super.onCreate()
        sessionStore = SessionStore(this)
        supabaseClient = SupabaseClient(sessionStore)
        debugRecorder = DebugRecorder(this, sessionStore)
        syncEngine = AutoSyncEngine(sessionStore, supabaseClient, debugRecorder, cacheDir)
    }

    suspend fun getCatalog(): CardCatalog = withContext(Dispatchers.IO) {
        cachedCatalog?.let { return@withContext it }
        val overrideDir = File(filesDir, "catalog")
        val hashesOverride = File(overrideDir, "hashes.json")
        val cardsOverride = File(overrideDir, "cards_index.json")

        val (hashesJson, cardsJson) = if (hashesOverride.exists() && cardsOverride.exists()) {
            hashesOverride.readText() to cardsOverride.readText()
        } else {
            val h = assets.open("generated/hashes.json").bufferedReader().use { it.readText() }
            val c = assets.open("generated/cards_index.json").bufferedReader().use { it.readText() }
            h to c
        }
        val catalog = CardCatalog.fromJsonStrings(hashesJson, cardsJson)
        cachedCatalog = catalog
        syncEngine.updateCatalogCount(catalog.size)
        catalog
    }

    suspend fun refreshCatalogFromRemote(baseUrl: String): Result<Int> = withContext(Dispatchers.IO) {
        runCatching {
            val (hashesJson, cardsJson) = supabaseClient.fetchCatalog(baseUrl)
            val catalog = CardCatalog.fromJsonStrings(hashesJson, cardsJson)
            val overrideDir = File(filesDir, "catalog").apply { mkdirs() }
            File(overrideDir, "hashes.json").writeText(hashesJson)
            File(overrideDir, "cards_index.json").writeText(cardsJson)
            cachedCatalog = catalog
            sessionStore.catalogBaseUrl = baseUrl
            sessionStore.catalogLastRefreshMs = System.currentTimeMillis()
            syncEngine.updateCatalogCount(catalog.size)
            catalog.size
        }
    }

    suspend fun refreshCatalogIfStale(maxAgeMs: Long = 7L * 24L * 60L * 60L * 1000L): Result<Int?> = withContext(Dispatchers.IO) {
        val elapsed = System.currentTimeMillis() - sessionStore.catalogLastRefreshMs
        if (elapsed < maxAgeMs) {
            return@withContext Result.success(null)
        }
        refreshCatalogFromRemote(sessionStore.catalogBaseUrl).map { it }
    }
}
