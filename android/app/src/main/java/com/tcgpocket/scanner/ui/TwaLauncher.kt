package com.tcgpocket.scanner.ui

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.trusted.TrustedWebActivityIntentBuilder
import com.tcgpocket.scanner.data.SessionStore
import com.tcgpocket.scanner.data.UrlValidator

/**
 * Opens the hosted personal web tracker as a borderless Trusted Web Activity (TWA)
 * using the user's existing Edge or Chrome login/cookies.
 *
 * Once `/.well-known/assetlinks.json` is live on Vercel with the release certificate's
 * SHA-256 fingerprint, Android hides the address bar completely for a native full-screen feel.
 * Until then (or if no TWA-capable browser is installed), falls back gracefully to a dark
 * Custom Tab or standard browser intent.
 */
object TwaLauncher {
    private const val TOOLBAR_DARK = 0xFF181818.toInt()
    private val PREFERRED_BROWSERS = listOf("com.microsoft.emmx", "com.android.chrome")

    fun openTracker(context: Context, rawUrl: String) {
        val candidate = rawUrl.trim().ifBlank { SessionStore.DEFAULT_TRACKER_URL }
        val cleanUrl = if (UrlValidator.isSafeHttpsUrl(candidate)) candidate else SessionStore.DEFAULT_TRACKER_URL
        val uri = Uri.parse(cleanUrl)

        val pkg = runCatching {
            CustomTabsClient.getPackageName(context, PREFERRED_BROWSERS)
        }.getOrNull()

        if (pkg == null) {
            fallbackOpen(context, uri)
            return
        }

        val appCtx = context.applicationContext
        var bound = false
        val connection = object : CustomTabsServiceConnection() {
            override fun onCustomTabsServiceConnected(name: ComponentName, client: CustomTabsClient) {
                runCatching {
                    client.warmup(0L)
                    val session = client.newSession(null)
                    val colors = CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(TOOLBAR_DARK)
                        .setNavigationBarColor(TOOLBAR_DARK)
                        .build()
                    val builder = TrustedWebActivityIntentBuilder(uri)
                        .setDefaultColorSchemeParams(colors)
                        .setColorScheme(androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_DARK)
                    if (session != null) {
                        builder.build(session).launchTrustedWebActivity(context)
                    } else {
                        fallbackOpen(context, uri)
                    }
                }.onFailure {
                    fallbackOpen(context, uri)
                }
                if (bound) {
                    runCatching { appCtx.unbindService(this) }
                    bound = false
                }
            }

            override fun onServiceDisconnected(name: ComponentName) {
                bound = false
            }
        }

        bound = runCatching {
            CustomTabsClient.bindCustomTabsService(appCtx, pkg, connection)
        }.getOrDefault(false)

        if (!bound) {
            fallbackOpen(context, uri)
        }
    }

    private fun fallbackOpen(context: Context, uri: Uri) {
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri))
        }
    }
}
