package com.tcgpocket.scanner.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecurityHardeningTest {
    @Test
    fun safeHttpsUrlAcceptsPublicHttpsAndRejectsUnsafeInputs() {
        assertTrue(UrlValidator.isSafeHttpsUrl("https://tcg-pocket-collection-tracker.vercel.app"))
        assertTrue(UrlValidator.isSafeHttpsUrl("https://example.com/path/to/file.json"))

        // Non-HTTPS / dangerous schemes
        assertFalse(UrlValidator.isSafeHttpsUrl("http://tcg-pocket-collection-tracker.vercel.app"))
        assertFalse(UrlValidator.isSafeHttpsUrl("javascript:alert(1)"))
        assertFalse(UrlValidator.isSafeHttpsUrl("file:///etc/passwd"))
        assertFalse(UrlValidator.isSafeHttpsUrl("content://com.android.contacts/data"))
        assertFalse(UrlValidator.isSafeHttpsUrl(""))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://example.com/foo\nbar"))

        // Userinfo / SSRF / loopback / RFC1918 / link-local / IP literals
        assertFalse(UrlValidator.isSafeHttpsUrl("https://user:pass@example.com"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://localhost"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://sub.localhost"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://printer.local"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://127.0.0.1"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://10.0.0.1"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://192.168.1.5"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://172.16.0.1"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://169.254.169.254/latest/meta-data"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://0.0.0.0"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://[::1]/"))
        assertFalse(UrlValidator.isSafeHttpsUrl("https://singlelabel"))
    }

    @Test
    fun allowedSupabaseUrlPreventsHostSpoofing() {
        assertTrue(UrlValidator.isAllowedSupabaseUrl("https://cjdqsonndawahfzzhcvr.supabase.co"))
        assertTrue(UrlValidator.isAllowedSupabaseUrl("https://custom.example.org", "https://custom.example.org"))

        assertFalse(UrlValidator.isAllowedSupabaseUrl("https://supabase.co"))
        assertFalse(UrlValidator.isAllowedSupabaseUrl("https://supabase.co.evil.com"))
        assertFalse(UrlValidator.isAllowedSupabaseUrl("https://evil.com/abc.supabase.co"))
        assertFalse(UrlValidator.isAllowedSupabaseUrl("https://a.b.supabase.co"))
        assertFalse(UrlValidator.isAllowedSupabaseUrl("http://cjdqsonndawahfzzhcvr.supabase.co"))
        assertFalse(UrlValidator.isAllowedSupabaseUrl("https://evil.com", "https://custom.example.org"))
    }

    @Test
    fun safeRelativeImagePathBlocksTraversalAndRedirects() {
        assertTrue(UrlValidator.isSafeRelativeImagePath("/images/en-US/A1-1.webp"))
        assertTrue(UrlValidator.isSafeRelativeImagePath("/images/en-US/B4b-339.webp"))

        assertFalse(UrlValidator.isSafeRelativeImagePath("https://evil.com/x.webp"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("//evil.com/x.webp"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("/images/../secret.json"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("/images/en-US/a\\b.webp"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("/images/en-US/a.webp?token=1"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("/images/en-US/a\nb.webp"))
        assertFalse(UrlValidator.isSafeRelativeImagePath("/other/A1-1.webp"))
    }

    @Test
    fun sanitizeErrorBodyRedactsTokensAndTruncates() {
        val raw = """{"error":"bad","access_token":"eyJhbGciOi.secret.sig","refresh_token":"rt_123"} Bearer abc.def.ghi"""
        val clean = UrlValidator.sanitizeErrorBody(raw)
        assertFalse(clean.contains("eyJhbGciOi"))
        assertFalse(clean.contains("rt_123"))
        assertFalse(clean.contains("abc.def.ghi"))
        assertTrue(clean.contains("[REDACTED]"))

        val long = "x".repeat(400)
        val truncated = UrlValidator.sanitizeErrorBody(long, maxLen = 180)
        assertEquals(181, truncated.length)
        assertTrue(truncated.endsWith("…"))
    }
}
