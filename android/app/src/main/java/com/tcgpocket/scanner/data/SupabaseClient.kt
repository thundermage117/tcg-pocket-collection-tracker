package com.tcgpocket.scanner.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.time.Instant
import java.util.concurrent.TimeUnit

data class CollectionEntry(
    val internalId: Int,
    val amountOwned: Int,
    val amountWanted: Int?,
    val collected: Boolean,
)

data class CardAmountUpdate(
    val internalId: Int,
    val amountOwned: Int,
    val collected: Boolean,
)

/**
 * Lightweight OkHttp client for Supabase Auth + PostgREST matching
 * `frontend/src/services/collection/collectionService.ts` and `accountService.ts`.
 */
class SupabaseClient(private val sessionStore: SessionStore) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    private fun requireConfig(): Pair<String, String> {
        val url = sessionStore.supabaseUrl
        val key = sessionStore.supabaseAnonKey
        if (url.isBlank() || key.isBlank()) {
            throw IOException("Missing Supabase URL or anon key")
        }
        return url to key
    }

    suspend fun sendOtp(email: String) = withContext(Dispatchers.IO) {
        val (baseUrl, anonKey) = requireConfig()
        val body = JSONObject()
            .put("email", email.trim())
            .put("create_user", false)
            .toString()
            .toRequestBody(jsonMedia)
        val req = Request.Builder()
            .url("$baseUrl/auth/v1/otp")
            .header("apikey", anonKey)
            .header("Content-Type", "application/json")
            .post(body)
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Send OTP failed (${resp.code}): ${resp.body?.string().orEmpty()}")
            }
        }
    }

    suspend fun verifyOtp(email: String, code: String): AuthSession = withContext(Dispatchers.IO) {
        val (baseUrl, anonKey) = requireConfig()
        val body = JSONObject()
            .put("email", email.trim())
            .put("token", code.trim())
            .put("type", "email")
            .toString()
            .toRequestBody(jsonMedia)
        val req = Request.Builder()
            .url("$baseUrl/auth/v1/verify")
            .header("apikey", anonKey)
            .header("Content-Type", "application/json")
            .post(body)
            .build()
        http.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IOException("Verify OTP failed (${resp.code}): $txt")
            }
            val session = parseAuthResponse(txt, email.trim())
            sessionStore.saveAuthSession(session)
            session
        }
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        val existing = sessionStore.getAuthSession()
        if (existing != null && sessionStore.supabaseUrl.isNotBlank() && sessionStore.supabaseAnonKey.isNotBlank()) {
            val req = Request.Builder()
                .url("${sessionStore.supabaseUrl}/auth/v1/logout")
                .header("apikey", sessionStore.supabaseAnonKey)
                .header("Authorization", "Bearer ${existing.accessToken}")
                .post("".toRequestBody(jsonMedia))
                .build()
            runCatching { http.newCall(req).execute().close() }
        }
        sessionStore.clearAuthSession()
    }

    private suspend fun requireValidToken(): AuthSession = withContext(Dispatchers.IO) {
        val session = sessionStore.getAuthSession() ?: throw IOException("Not signed in")
        val nowSec = System.currentTimeMillis() / 1000L
        if (session.expiresAtEpochSec > nowSec + 60L) {
            return@withContext session
        }
        val (baseUrl, anonKey) = requireConfig()
        val body = JSONObject()
            .put("refresh_token", session.refreshToken)
            .toString()
            .toRequestBody(jsonMedia)
        val req = Request.Builder()
            .url("$baseUrl/auth/v1/token?grant_type=refresh_token")
            .header("apikey", anonKey)
            .header("Content-Type", "application/json")
            .post(body)
            .build()
        http.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IOException("Session expired (${resp.code}): $txt")
            }
            val refreshed = parseAuthResponse(txt, session.email)
            sessionStore.saveAuthSession(refreshed)
            refreshed
        }
    }

    private fun parseAuthResponse(bodyText: String, fallbackEmail: String): AuthSession {
        val json = JSONObject(bodyText)
        val access = json.getString("access_token")
        val refresh = json.getString("refresh_token")
        val expiresAt = if (json.has("expires_at")) {
            json.getLong("expires_at")
        } else {
            val expiresIn = json.optLong("expires_in", 3600L)
            (System.currentTimeMillis() / 1000L) + expiresIn
        }
        val email = json.optJSONObject("user")?.optString("email").orEmpty().ifBlank { fallbackEmail }
        return AuthSession(access, refresh, expiresAt, email)
    }

    /** Keyset-paginated fetch on `internal_id` matching `collectionService.ts`. */
    suspend fun fetchCollection(profileEmail: String): MutableMap<Int, CollectionEntry> = withContext(Dispatchers.IO) {
        val (baseUrl, anonKey) = requireConfig()
        val session = requireValidToken()
        val encodedEmail = URLEncoder.encode(profileEmail, "UTF-8")
        val result = HashMap<Int, CollectionEntry>(2048)
        var afterId: Int? = null

        while (true) {
            val filter = buildString {
                append("$baseUrl/rest/v1/card_amounts?select=internal_id,amount_owned,amount_wanted,collected")
                append("&email=eq.$encodedEmail")
                append("&order=internal_id.asc&limit=$PAGE_SIZE")
                if (afterId != null) {
                    append("&internal_id=gt.$afterId")
                }
            }
            val req = Request.Builder()
                .url(filter)
                .header("apikey", anonKey)
                .header("Authorization", "Bearer ${session.accessToken}")
                .get()
                .build()

            val pageSize = http.newCall(req).execute().use { resp ->
                val txt = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IOException("Fetch collection failed (${resp.code}): $txt")
                }
                val arr = JSONArray(txt)
                for (i in 0 until arr.length()) {
                    val row = arr.getJSONObject(i)
                    val iid = row.getInt("internal_id")
                    val wanted = if (row.isNull("amount_wanted")) null else row.getInt("amount_wanted")
                    result[iid] = CollectionEntry(
                        internalId = iid,
                        amountOwned = row.getInt("amount_owned"),
                        amountWanted = wanted,
                        collected = row.getBoolean("collected"),
                    )
                    afterId = iid
                }
                arr.length()
            }
            if (pageSize < PAGE_SIZE) break
        }
        result
    }

    /** Upsert changed cards (preserving `amount_wanted`) and bump `accounts.collection_last_updated`. */
    suspend fun upsertCards(
        profileEmail: String,
        updates: List<CardAmountUpdate>,
        existing: Map<Int, CollectionEntry>,
    ) = withContext(Dispatchers.IO) {
        if (updates.isEmpty()) return@withContext
        val (baseUrl, anonKey) = requireConfig()
        val session = requireValidToken()
        val nowIso = Instant.now().toString()

        val rows = JSONArray()
        val seen = HashSet<Int>()
        for (u in updates) {
            if (!seen.add(u.internalId)) continue
            val prev = existing[u.internalId]
            val obj = JSONObject()
                .put("email", profileEmail)
                .put("internal_id", u.internalId)
                .put("amount_owned", u.amountOwned)
                .put("collected", u.collected || (prev?.collected == true) || u.amountOwned > 0)
                .put("updated_at", nowIso)
            if (prev?.amountWanted != null) {
                obj.put("amount_wanted", prev.amountWanted)
            } else {
                obj.put("amount_wanted", JSONObject.NULL)
            }
            rows.put(obj)
        }

        val upsertReq = Request.Builder()
            .url("$baseUrl/rest/v1/card_amounts?on_conflict=email,internal_id")
            .header("apikey", anonKey)
            .header("Authorization", "Bearer ${session.accessToken}")
            .header("Content-Type", "application/json")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(rows.toString().toRequestBody(jsonMedia))
            .build()
        http.newCall(upsertReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Upsert card_amounts failed (${resp.code}): ${resp.body?.string().orEmpty()}")
            }
        }

        val encodedEmail = URLEncoder.encode(profileEmail, "UTF-8")
        val tsBody = JSONObject().put("collection_last_updated", nowIso).toString().toRequestBody(jsonMedia)
        val tsReq = Request.Builder()
            .url("$baseUrl/rest/v1/accounts?email=eq.$encodedEmail")
            .header("apikey", anonKey)
            .header("Authorization", "Bearer ${session.accessToken}")
            .header("Content-Type", "application/json")
            .header("Prefer", "return=minimal")
            .patch(tsBody)
            .build()
        http.newCall(tsReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Update timestamp failed (${resp.code}): ${resp.body?.string().orEmpty()}")
            }
        }
    }

    private val imageCache = object : LinkedHashMap<String, ByteArray>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>?): Boolean = size > 64
    }

    /** Optional helper to pull updated hashes + cards metadata from a Vercel deployment. */
    suspend fun fetchCatalog(catalogBaseUrl: String): Pair<String, String> = withContext(Dispatchers.IO) {
        val base = catalogBaseUrl.trimEnd('/')
        val hashesReq = Request.Builder().url("$base/hashes/en-US/hashes.json").get().build()
        val hashesText = http.newCall(hashesReq).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("Fetch hashes failed (${resp.code})")
            resp.body?.string().orEmpty()
        }
        val cardsReq = Request.Builder().url("$base/cards_index.json").get().build()
        val cardsText = http.newCall(cardsReq).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("Fetch cards_index.json failed (${resp.code})")
            resp.body?.string().orEmpty()
        }
        hashesText to cardsText
    }

    /** Fetch & lightly cache a card reference WebP thumbnail. */
    suspend fun fetchImageBytes(url: String): ByteArray? = withContext(Dispatchers.IO) {
        synchronized(imageCache) {
            imageCache[url]?.let { return@withContext it }
        }
        runCatching {
            val req = Request.Builder().url(url).get().build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val bytes = resp.body?.bytes() ?: return@runCatching null
                synchronized(imageCache) { imageCache[url] = bytes }
                bytes
            }
        }.getOrNull()
    }

    companion object {
        private const val PAGE_SIZE = 1000
    }
}
