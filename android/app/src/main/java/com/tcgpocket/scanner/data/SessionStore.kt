package com.tcgpocket.scanner.data

import android.content.Context
import com.tcgpocket.scanner.BuildConfig

enum class DebugCaptureMode(val wireName: String, val label: String) {
    OFF("off", "Off"),
    FLAGGED_ONLY("flagged", "Flagged only"),
    ALL_SETTLED("all", "All settled");

    companion object {
        fun fromWire(value: String?): DebugCaptureMode =
            entries.firstOrNull { it.wireName == value } ?: OFF
    }
}

data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtEpochSec: Long,
    val email: String,
)

class SessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("tcg_scanner_prefs", Context.MODE_PRIVATE)

    var supabaseUrl: String
        get() = prefs.getString(KEY_SUPA_URL, BuildConfig.DEFAULT_SUPABASE_URL).orEmpty().trimEnd('/')
        set(value) = prefs.edit().putString(KEY_SUPA_URL, value.trim().trimEnd('/')).apply()

    var supabaseAnonKey: String
        get() = prefs.getString(KEY_SUPA_ANON, BuildConfig.DEFAULT_SUPABASE_ANON_KEY).orEmpty().trim()
        set(value) = prefs.edit().putString(KEY_SUPA_ANON, value.trim()).apply()

    var isAltProfile: Boolean
        get() = prefs.getBoolean(KEY_IS_ALT, false)
        set(value) = prefs.edit().putBoolean(KEY_IS_ALT, value).apply()

    var expansionFilter: String?
        get() = prefs.getString(KEY_EXP_FILTER, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().putString(KEY_EXP_FILTER, value).apply()

    var debugMode: DebugCaptureMode
        get() = DebugCaptureMode.fromWire(prefs.getString(KEY_DEBUG_MODE, DebugCaptureMode.OFF.wireName))
        set(value) = prefs.edit().putString(KEY_DEBUG_MODE, value.wireName).apply()

    var catalogBaseUrl: String
        get() = prefs.getString(KEY_CATALOG_URL, "").orEmpty().trimEnd('/').ifBlank { DEFAULT_TRACKER_URL }
        set(value) = prefs.edit().putString(KEY_CATALOG_URL, value.trim().trimEnd('/')).apply()

    var catalogLastRefreshMs: Long
        get() = prefs.getLong(KEY_CATALOG_LAST_REFRESH_MS, 0L)
        set(value) = prefs.edit().putLong(KEY_CATALOG_LAST_REFRESH_MS, value).apply()

    var overlayX: Int
        get() = prefs.getInt(KEY_OVERLAY_X, Int.MIN_VALUE)
        set(value) = prefs.edit().putInt(KEY_OVERLAY_X, value).apply()

    var overlayY: Int
        get() = prefs.getInt(KEY_OVERLAY_Y, Int.MIN_VALUE)
        set(value) = prefs.edit().putInt(KEY_OVERLAY_Y, value).apply()

    var autoWatchPtcgp: Boolean
        get() = prefs.getBoolean(KEY_AUTO_WATCH_PTCGP, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_WATCH_PTCGP, value).apply()

    fun getAuthSession(): AuthSession? {
        val rawAccess = prefs.getString(KEY_ACCESS_TOKEN, null) ?: return null
        val rawRefresh = prefs.getString(KEY_REFRESH_TOKEN, null) ?: return null
        val email = prefs.getString(KEY_EMAIL, null) ?: return null
        val expiresAt = prefs.getLong(KEY_EXPIRES_AT, 0L)

        val access = SecureTokenCipher.decrypt(rawAccess) ?: return null
        val refresh = SecureTokenCipher.decrypt(rawRefresh) ?: return null
        val session = AuthSession(access, refresh, expiresAt, email)

        // Transparently migrate legacy plaintext tokens into Keystore-encrypted form.
        if (!SecureTokenCipher.isEncrypted(rawAccess) || !SecureTokenCipher.isEncrypted(rawRefresh)) {
            saveAuthSession(session)
        }
        return session
    }

    fun saveAuthSession(session: AuthSession) {
        val encAccess = SecureTokenCipher.encrypt(session.accessToken)
        val encRefresh = SecureTokenCipher.encrypt(session.refreshToken)
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, encAccess)
            .putString(KEY_REFRESH_TOKEN, encRefresh)
            .putLong(KEY_EXPIRES_AT, session.expiresAtEpochSec)
            .putString(KEY_EMAIL, session.email)
            .apply()
    }

    fun clearAuthSession() {
        prefs.edit()
            .remove(KEY_ACCESS_TOKEN)
            .remove(KEY_REFRESH_TOKEN)
            .remove(KEY_EXPIRES_AT)
            .remove(KEY_EMAIL)
            .apply()
    }

    fun activeProfileEmail(): String? {
        val login = getAuthSession()?.email ?: return null
        return if (isAltProfile) "alt:$login" else login
    }

    companion object {
        const val DEFAULT_TRACKER_URL = "https://tcg-pocket-collection-tracker.vercel.app"
        private const val KEY_SUPA_URL = "supabase_url"
        private const val KEY_SUPA_ANON = "supabase_anon_key"
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_EXPIRES_AT = "expires_at"
        private const val KEY_EMAIL = "login_email"
        private const val KEY_IS_ALT = "is_alt_profile"
        private const val KEY_EXP_FILTER = "expansion_filter"
        private const val KEY_DEBUG_MODE = "debug_mode"
        private const val KEY_CATALOG_URL = "catalog_base_url"
        private const val KEY_CATALOG_LAST_REFRESH_MS = "catalog_last_refresh_ms"
        private const val KEY_OVERLAY_X = "overlay_x"
        private const val KEY_OVERLAY_Y = "overlay_y"
        private const val KEY_AUTO_WATCH_PTCGP = "auto_watch_ptcgp"
    }
}
