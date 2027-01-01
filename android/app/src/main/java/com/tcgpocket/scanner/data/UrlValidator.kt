package com.tcgpocket.scanner.data

import java.io.IOException
import java.net.URI
import java.util.Locale

/**
 * Pure-Kotlin strict URL, image-path, and error-body validators to prevent SSRF,
 * token exfiltration, unsafe intent schemes, path traversal, and log leaks.
 */
object UrlValidator {
    private val IPV4_REGEX = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")
    private val HOST_LABEL_REGEX = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
    private val TOKEN_REDACT_REGEX = Regex(
        """(?i)(bearer\s+[a-z0-9._\-]+|"(?:access_token|refresh_token|apikey)"\s*:\s*"[^"]*"|(?:access_token|refresh_token)=[^\s&]+)""",
    )

    fun isSafeHttpsUrl(raw: String): Boolean {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() || it < ' ' }) return false
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        if (!uri.userInfo.isNullOrEmpty()) return false
        val host = uri.host?.lowercase(Locale.US)?.trimEnd('.') ?: return false
        if (host.isEmpty()) return false
        if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false
        if (host.startsWith("[") || host.contains(':')) return false // reject IPv6 literals
        if (IPV4_REGEX.matches(host)) return false // reject all raw IPv4 literals (loopback/RFC1918/link-local)
        val labels = host.split('.')
        if (labels.size < 2) return false
        return labels.all { HOST_LABEL_REGEX.matches(it) }
    }

    fun requireHttpsUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        if (!isSafeHttpsUrl(trimmed)) {
            throw IOException("Blocked unsafe URL (HTTPS public host required)")
        }
        return trimmed
    }

    fun isAllowedSupabaseUrl(raw: String, configuredDefault: String = ""): Boolean {
        if (!isSafeHttpsUrl(raw)) return false
        val host = runCatching { URI(raw.trim()).host?.lowercase(Locale.US)?.trimEnd('.') }.getOrNull() ?: return false
        if (host.endsWith(".supabase.co") && host.removeSuffix(".supabase.co").let { it.isNotEmpty() && !it.contains('.') }) {
            return true
        }
        val defaultHost = configuredDefault.trim().takeIf { it.isNotEmpty() }?.let {
            runCatching { URI(it).host?.lowercase(Locale.US)?.trimEnd('.') }.getOrNull()
        }
        return defaultHost != null && host == defaultHost
    }

    fun requireSupabaseUrl(raw: String, configuredDefault: String = ""): String {
        val trimmed = raw.trim().trimEnd('/')
        if (!isAllowedSupabaseUrl(trimmed, configuredDefault)) {
            throw IOException("Blocked untrusted Supabase URL")
        }
        return trimmed
    }

    fun isSafeRelativeImagePath(path: String): Boolean {
        if (path.isEmpty() || !path.startsWith("/images/")) return false
        if (path.contains("..") || path.contains('\\') || path.contains('?') || path.contains('#')) return false
        if (path.any { it.isWhitespace() || it < ' ' }) return false
        return true
    }

    fun sanitizeErrorBody(raw: String, maxLen: Int = 180): String {
        val redacted = TOKEN_REDACT_REGEX.replace(raw, "[REDACTED]")
        val collapsed = redacted.replace('\n', ' ').replace('\r', ' ').trim()
        return if (collapsed.length <= maxLen) collapsed else collapsed.take(maxLen) + "…"
    }
}
