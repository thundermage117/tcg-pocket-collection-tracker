package com.tcgpocket.scanner.capture

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

/**
 * Translucent trampoline Activity launched by [PtcgpWatcherService] so Android's required
 * 1-tap MediaProjection consent popup appears cleanly over PTCGP.
 */
class AutoStartCaptureActivity : ComponentActivity() {
    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        isPromptActive = false
        promptStartedAtMs = 0L
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            Log.d(TAG, "prompt OK -> starting overlay service")
            val svc = Intent(this, ScannerOverlayService::class.java)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_CODE, result.resultCode)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_DATA, result.data)
            ContextCompat.startForegroundService(this, svc)
        } else {
            Log.d(TAG, "prompt canceled (resultCode=${result.resultCode})")
            PtcgpWatcherService.markDismissedForVisit()
        }
        finish()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (ScannerOverlayService.isRunning() || !Settings.canDrawOverlays(this)) {
            Log.d(TAG, "prompt skipped (running=${ScannerOverlayService.isRunning()}, overlay=${Settings.canDrawOverlays(this)})")
            finish()
            return
        }
        if (intent?.hasExtra(EXTRA_IS_ALT) == true) {
            (application as com.tcgpocket.scanner.ScannerApp).sessionStore.isAltProfile =
                intent.getBooleanExtra(EXTRA_IS_ALT, false)
        }
        isPromptActive = true
        promptStartedAtMs = SystemClock.elapsedRealtime()
        Log.d(TAG, "launching MediaProjection prompt")
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val captureIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        } else {
            mpm.createScreenCaptureIntent()
        }
        projectionLauncher.launch(captureIntent)
    }

    override fun onDestroy() {
        isPromptActive = false
        promptStartedAtMs = 0L
        super.onDestroy()
    }

    companion object {
        const val EXTRA_IS_ALT = "extra_is_alt"
        private const val TAG = "PtcgpWatcher"
        private const val PROMPT_TIMEOUT_MS = 10_000L

        @Volatile
        private var isPromptActive = false

        @Volatile
        private var promptStartedAtMs = 0L

        fun isPromptInFlight(nowMs: Long = SystemClock.elapsedRealtime()): Boolean =
            isPromptActive && (nowMs - promptStartedAtMs) < PROMPT_TIMEOUT_MS
    }
}
