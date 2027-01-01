package com.tcgpocket.scanner.capture

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityWindowInfo
import com.tcgpocket.scanner.ScannerApp

/**
 * Minimal AccessibilityService that watches `TYPE_WINDOW_STATE_CHANGED` and `TYPE_WINDOWS_CHANGED`
 * (using interactive window root package names only — never reading text or child views) so Unity
 * apps like PTCGP are detected reliably on every launch.
 */
class PtcgpWatcherService : AccessibilityService() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val profilePromptOverlay by lazy { ProfilePromptOverlay(this) }

    private val autoStopRunnable = Runnable {
        if (ScannerOverlayService.isRunning()) {
            Log.d(TAG, "auto-stopping overlay after exit timeout")
            ScannerOverlayService.requestStop()
        }
    }
    private val autoDismissPromptRunnable = Runnable {
        if (profilePromptOverlay.isShowing) {
            Log.d(TAG, "auto-dismissing profile chooser after timeout")
            profilePromptOverlay.dismiss()
            markDismissedForVisit()
        }
    }
    private val showPromptRunnable = Runnable {
        val app = application as ScannerApp
        if (ScannerOverlayService.isRunning() ||
            !Settings.canDrawOverlays(this) ||
            !app.sessionStore.autoWatchPtcgp ||
            AutoStartCaptureActivity.isPromptInFlight() ||
            profilePromptOverlay.isShowing
        ) {
            return@Runnable
        }
        Log.d(TAG, "showing floating Main/Alt chooser")
        profilePromptOverlay.show(
            isAltLastUsed = app.sessionStore.isAltProfile,
            onPick = { isAlt ->
                mainHandler.removeCallbacks(autoDismissPromptRunnable)
                app.sessionStore.isAltProfile = isAlt
                Log.d(TAG, "picked profile isAlt=$isAlt -> launching MediaProjection prompt")
                val promptIntent = Intent(this, AutoStartCaptureActivity::class.java)
                    .putExtra(AutoStartCaptureActivity.EXTRA_IS_ALT, isAlt)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                runCatching { startActivity(promptIntent) }
                    .onFailure { Log.d(TAG, "startActivity failed: ${it.message}") }
            },
            onDismiss = {
                mainHandler.removeCallbacks(autoDismissPromptRunnable)
                Log.d(TAG, "dismissed floating Main/Alt chooser")
                markDismissedForVisit()
            },
        )
        mainHandler.removeCallbacks(autoDismissPromptRunnable)
        mainHandler.postDelayed(autoDismissPromptRunnable, PROMPT_AUTO_DISMISS_MS)
    }
    private val recheckRunnable = Runnable {
        val pkg = resolveActiveAppPackage(null)
        if (pkg != null) {
            handleResolvedPackage(pkg)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeService = this
        Log.d(TAG, "watcher connected")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val type = event.eventType
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && type != AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            return
        }

        val pkg = resolveActiveAppPackage(event)
        if (pkg == null) {
            if (type == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
                mainHandler.removeCallbacks(recheckRunnable)
                mainHandler.postDelayed(recheckRunnable, UNITY_RECHECK_DELAY_MS)
            }
            return
        }
        mainHandler.removeCallbacks(recheckRunnable)
        handleResolvedPackage(pkg)
    }

    private fun resolveActiveAppPackage(event: AccessibilityEvent?): String? {
        // Primary: WindowManager's interactive application windows (reliable for Unity SurfaceView games).
        val appWindows = runCatching {
            windows?.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
        }.getOrNull()

        if (!appWindows.isNullOrEmpty()) {
            val focused = appWindows.filter { it.isFocused || it.isActive }.maxByOrNull { it.layer }
                ?: appWindows.maxByOrNull { it.layer }
            val winPkg = runCatching { focused?.root?.packageName?.toString() }.getOrNull()
            if (!winPkg.isNullOrBlank() && winPkg !in PtcgpWatchController.IGNORED_TRANSIENT_PACKAGES) {
                return winPkg
            }
        }

        // Fallback: event packageName on window state changes.
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val evPkg = event.packageName?.toString()
            if (!evPkg.isNullOrBlank() && evPkg !in PtcgpWatchController.IGNORED_TRANSIENT_PACKAGES) {
                return evPkg
            }
        }
        return null
    }

    private fun clearPrompt() {
        mainHandler.removeCallbacks(showPromptRunnable)
        mainHandler.removeCallbacks(autoDismissPromptRunnable)
        profilePromptOverlay.dismiss()
    }

    private fun handleResolvedPackage(pkg: String) {
        val app = application as ScannerApp
        val nowMs = SystemClock.elapsedRealtime()
        val overlayRunning = ScannerOverlayService.isRunning()
        val canPrompt = (app.sessionStore.getAuthSession() != null) &&
            Settings.canDrawOverlays(this) &&
            !AutoStartCaptureActivity.isPromptInFlight(nowMs) &&
            !profilePromptOverlay.isShowing

        val action = controller.onWindowPackageChanged(
            pkg = pkg,
            nowMs = nowMs,
            isOverlayRunning = overlayRunning,
            autoWatchEnabled = app.sessionStore.autoWatchPtcgp,
            canPrompt = canPrompt,
        )

        if (action != PtcgpWatchAction.NONE) {
            val label = when (pkg) {
                PtcgpWatchController.PTCGP_PACKAGE -> "PTCGP"
                PtcgpWatchController.SCANNER_PACKAGE -> "SCANNER"
                else -> "OTHER"
            }
            Log.d(TAG, "pkg=$label running=$overlayRunning canPrompt=$canPrompt -> $action")
        }

        when (action) {
            PtcgpWatchAction.NONE -> Unit
            PtcgpWatchAction.SHOW_OVERLAY -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                clearPrompt()
                ScannerOverlayService.setAutoHidden(false)
            }
            PtcgpWatchAction.HIDE_OVERLAY_KEEP_ALIVE -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                clearPrompt()
                ScannerOverlayService.setAutoHidden(true)
            }
            PtcgpWatchAction.HIDE_OVERLAY_AND_SCHEDULE_STOP -> {
                clearPrompt()
                ScannerOverlayService.setAutoHidden(true)
                mainHandler.removeCallbacks(autoStopRunnable)
                mainHandler.postDelayed(autoStopRunnable, PtcgpWatchController.AUTO_STOP_DELAY_MS)
            }
            PtcgpWatchAction.DISMISS_PROMPT -> {
                clearPrompt()
            }
            PtcgpWatchAction.PROMPT_START -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                if (!profilePromptOverlay.isShowing) {
                    mainHandler.removeCallbacks(showPromptRunnable)
                    mainHandler.postDelayed(showPromptRunnable, PROMPT_SHOW_DELAY_MS)
                }
            }
        }
    }

    override fun onInterrupt() {
        mainHandler.removeCallbacks(autoStopRunnable)
        mainHandler.removeCallbacks(recheckRunnable)
        clearPrompt()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(autoStopRunnable)
        mainHandler.removeCallbacks(recheckRunnable)
        clearPrompt()
        if (activeService === this) activeService = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "PtcgpWatcher"
        private const val UNITY_RECHECK_DELAY_MS = 350L
        private const val PROMPT_SHOW_DELAY_MS = 1_800L
        private const val PROMPT_AUTO_DISMISS_MS = 15_000L
        private val controller = PtcgpWatchController()

        @Volatile
        private var activeService: PtcgpWatcherService? = null

        fun markDismissedForVisit() {
            controller.markDismissedForCurrentVisit()
        }

        fun isEnabledInSettings(context: Context): Boolean {
            val enabled = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val component = ComponentName(context, PtcgpWatcherService::class.java)
            val full = component.flattenToString()
            val short = component.flattenToShortString()
            return enabled.split(':').any { it.equals(full, ignoreCase = true) || it.equals(short, ignoreCase = true) }
        }
    }
}
