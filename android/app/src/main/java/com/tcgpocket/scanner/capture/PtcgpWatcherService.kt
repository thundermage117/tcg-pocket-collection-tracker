package com.tcgpocket.scanner.capture

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import com.tcgpocket.scanner.ScannerApp

/**
 * Minimal, least-privilege AccessibilityService (`canRetrieveWindowContent=false`) that watches
 * only `TYPE_WINDOW_STATE_CHANGED` package names so the scanner auto-prompts when PTCGP opens,
 * auto-hides immediately when leaving, and auto-stops 15 s later.
 */
class PtcgpWatcherService : AccessibilityService() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val autoStopRunnable = Runnable {
        if (ScannerOverlayService.isRunning()) {
            ScannerOverlayService.requestStop()
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeService = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        val app = application as ScannerApp
        val canPrompt = (app.sessionStore.getAuthSession() != null) &&
            Settings.canDrawOverlays(this) &&
            !AutoStartCaptureActivity.isPromptActive

        val action = controller.onWindowPackageChanged(
            pkg = pkg,
            nowMs = SystemClock.elapsedRealtime(),
            isOverlayRunning = ScannerOverlayService.isRunning(),
            autoWatchEnabled = app.sessionStore.autoWatchPtcgp,
            canPrompt = canPrompt,
        )

        when (action) {
            PtcgpWatchAction.NONE -> Unit
            PtcgpWatchAction.SHOW_OVERLAY -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                ScannerOverlayService.setAutoHidden(false)
            }
            PtcgpWatchAction.HIDE_OVERLAY_KEEP_ALIVE -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                ScannerOverlayService.setAutoHidden(true)
            }
            PtcgpWatchAction.HIDE_OVERLAY_AND_SCHEDULE_STOP -> {
                ScannerOverlayService.setAutoHidden(true)
                mainHandler.removeCallbacks(autoStopRunnable)
                mainHandler.postDelayed(autoStopRunnable, PtcgpWatchController.AUTO_STOP_DELAY_MS)
            }
            PtcgpWatchAction.PROMPT_START -> {
                mainHandler.removeCallbacks(autoStopRunnable)
                val promptIntent = Intent(this, AutoStartCaptureActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                runCatching { startActivity(promptIntent) }
            }
        }
    }

    override fun onInterrupt() {
        mainHandler.removeCallbacks(autoStopRunnable)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(autoStopRunnable)
        if (activeService === this) activeService = null
        super.onDestroy()
    }

    companion object {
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
