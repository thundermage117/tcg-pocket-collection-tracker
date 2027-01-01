package com.tcgpocket.scanner.data

import com.tcgpocket.scanner.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URLEncoder
import java.net.UnknownHostException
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
    private val pool = ConnectionPool(5, 5, TimeUnit.MINUTES)

    // Resilient DNS: tries system resolver first, then falls back to Cloudflare DoH (1.1.1.1)
    // to survive transient Android app-unfreeze or ISP DNS drops on `*.supabase.co`.
    private val dohHttp = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val fallbackDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            return try {
                Dns.SYSTEM.lookup(hostname)
            } catch (sysErr: UnknownHostException) {
                resolveViaCloudflareDoh(hostname).ifEmpty { throw sysErr }
            }
        }
    }

    private fun resolveViaCloudflareDoh(hostname: String): List<InetAddress> {
        val safeHost = hostname.trim().lowercase()
        if (safeHost.isEmpty() || !safeHost.contains('.')) return emptyList()
        return runCatching {
            val encoded = URLEncoder.encode(safeHost, "UTF-8")
            val req = Request.Builder()
                .url("https://1.1.1.1/dns-query?name=$encoded&type=A")
                .header("Accept", "application/dns-json")
                .get()
                .build()
            dohHttp.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return emptyList()
                val text = String(readBoundedBytes(resp.body, 64 * 1024), Charsets.UTF_8)
                val answers = JSONObject(text).optJSONArray("Answer") ?: return emptyList()
                val result = ArrayList<InetAddress>(answers.length())
                for (i in 0 until answers.length()) {
                    val ans = answers.optJSONObject(i) ?: continue
                    if (ans.optInt("type") != 1) continue // A record only
                    val ipStr = ans.optString("data").trim()
                    if (!IPV4_LITERAL_REGEX.matches(ipStr)) continue
                    val addr = runCatching { InetAddress.getByName(ipStr) }.getOrNull() ?: continue
                    if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isSiteLocalAddress || addr.isLinkLocalAddress) {
                        continue
                    }
                    result.add(addr)
                }
                result
            }
        }.getOrDefault(emptyList())
    }

    private fun <T> executeWithRetry(attempts: Int = 3, block: () -> T): T {
        val delays = longArrayOf(350L, 800L)
        var lastErr: IOException? = null
        for (i in 0 until attempts) {
            try {
                return block()
            } catch (e: IOException) {
                val transient = e is UnknownHostException || e is ConnectException || e is SocketTimeoutException
                if (!transient || i == attempts - 1) throw e
                lastErr = e
                runCatching { Thread.sleep(delays.getOrElse(i) { 800L }) }
            }
        }
        throw lastErr ?: IOException("Request failed")
    }

    // Never follow redirects on authenticated requests to prevent token exfiltration.
    private val authHttp = OkHttpClient.Builder()
        .connectionPool(pool)
        .dns(fallbackDns)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    // Public client for static catalog & thumbnail fetches (also blocks HTTP downgrades).
    private val publicHttp = OkHttpClient.Builder()
        .connectionPool(pool)
        .dns(fallbackDns)
        .followRedirects(true)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private fun requireConfig(): Pair<String, String> {
        val url = sessionStore.supabaseUrl
        val key = sessionStore.supabaseAnonKey
        if (url.isBlank() || key.isBlank()) {
            throw IOException("Missing Supabase URL or anon key")
        }
        val safeUrl = UrlValidator.requireSupabaseUrl(url, BuildConfig.DEFAULT_SUPABASE_URL)
        return safeUrl to key
    }

    private fun readBoundedBytes(body: ResponseBody?, maxBytes: Int): ByteArray {
        val stream = body?.byteStream() ?: return ByteArray(0)
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        stream.use { input ->
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                total += n
                if (total > maxBytes) {
                    throw IOException("Response exceeded size limit ($maxBytes bytes)")
                }
                out.write(buf, 0, n)
            }
        }
        return out.toByteArray()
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
        executeWithRetry {
            authHttp.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val msg = UrlValidator.sanitizeErrorBody(resp.body?.string().orEmpty())
                    throw IOException("Send OTP failed (${resp.code}): $msg")
                }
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
        executeWithRetry {
            authHttp.newCall(req).execute().use { resp ->
                val txt = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IOException("Verify OTP failed (${resp.code}): ${UrlValidator.sanitizeErrorBody(txt)}")
                }
                val session = parseAuthResponse(txt, email.trim())
                sessionStore.saveAuthSession(session)
                session
            }
        }
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        val existing = sessionStore.getAuthSession()
        if (existing != null && sessionStore.supabaseUrl.isNotBlank() && sessionStore.supabaseAnonKey.isNotBlank()) {
            val safeBase = runCatching {
                UrlValidator.requireSupabaseUrl(sessionStore.supabaseUrl, BuildConfig.DEFAULT_SUPABASE_URL)
            }.getOrNull()
            if (safeBase != null) {
                val req = Request.Builder()
                    .url("$safeBase/auth/v1/logout")
                    .header("apikey", sessionStore.supabaseAnonKey)
                    .header("Authorization", "Bearer ${existing.accessToken}")
                    .post("".toRequestBody(jsonMedia))
                    .build()
                runCatching { authHttp.newCall(req).execute().close() }
            }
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
        executeWithRetry {
            authHttp.newCall(req).execute().use { resp ->
                val txt = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IOException("Session expired (${resp.code}): ${UrlValidator.sanitizeErrorBody(txt)}")
                }
                val refreshed = parseAuthResponse(txt, session.email)
                sessionStore.saveAuthSession(refreshed)
                refreshed
            }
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

            val pageSize = executeWithRetry {
                authHttp.newCall(req).execute().use { resp ->
                    val txt = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IOException("Fetch collection failed (${resp.code}): ${UrlValidator.sanitizeErrorBody(txt)}")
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
        executeWithRetry {
            authHttp.newCall(upsertReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val msg = UrlValidator.sanitizeErrorBody(resp.body?.string().orEmpty())
                    throw IOException("Upsert card_amounts failed (${resp.code}): $msg")
                }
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
        executeWithRetry {
            authHttp.newCall(tsReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val msg = UrlValidator.sanitizeErrorBody(resp.body?.string().orEmpty())
                    throw IOException("Update timestamp failed (${resp.code}): $msg")
                }
            }
        }
    }

    private val imageCache = object : LinkedHashMap<String, ByteArray>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>?): Boolean = size > 64
    }

    /** Optional helper to pull updated hashes + cards metadata from a Vercel deployment. */
    suspend fun fetchCatalog(catalogBaseUrl: String): Pair<String, String> = withContext(Dispatchers.IO) {
        val base = UrlValidator.requireHttpsUrl(catalogBaseUrl)
        val hashesReq = Request.Builder().url("$base/hashes/en-US/hashes.json").get().build()
        val hashesText = executeWithRetry {
            publicHttp.newCall(hashesReq).execute().use { resp ->
                if (!resp.isSuccessful) throw IOException("Fetch hashes failed (${resp.code})")
                String(readBoundedBytes(resp.body, MAX_HASHES_BYTES), Charsets.UTF_8)
            }
        }
        val cardsReq = Request.Builder().url("$base/cards_index.json").get().build()
        val cardsText = executeWithRetry {
            publicHttp.newCall(cardsReq).execute().use { resp ->
                if (!resp.isSuccessful) throw IOException("Fetch cards_index.json failed (${resp.code})")
                String(readBoundedBytes(resp.body, MAX_CARDS_INDEX_BYTES), Charsets.UTF_8)
            }
        }
        hashesText to cardsText
    }

    /** Fetch & lightly cache a card reference WebP thumbnail. */
    suspend fun fetchImageBytes(url: String): ByteArray? = withContext(Dispatchers.IO) {
        if (!UrlValidator.isSafeHttpsUrl(url)) return@withContext null
        synchronized(imageCache) {
            imageCache[url]?.let { return@withContext it }
        }
        runCatching {
            val req = Request.Builder().url(url).get().build()
            publicHttp.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val bytes = readBoundedBytes(resp.body, MAX_IMAGE_BYTES)
                if (bytes.isEmpty()) return@runCatching null
                synchronized(imageCache) { imageCache[url] = bytes }
                bytes
            }
        }.getOrNull()
    }

    companion object {
        private val IPV4_LITERAL_REGEX = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")
        private const val PAGE_SIZE = 1000
        private const val MAX_HASHES_BYTES = 20 * 1024 * 1024
        private const val MAX_CARDS_INDEX_BYTES = 10 * 1024 * 1024
        private const val MAX_IMAGE_BYTES = 2 * 1024 * 1024
    }
}
