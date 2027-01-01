package com.tcgpocket.scanner.capture

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.provider.Settings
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
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val svc = Intent(this, ScannerOverlayService::class.java)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_CODE, result.resultCode)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_DATA, result.data)
            ContextCompat.startForegroundService(this, svc)
        } else {
            PtcgpWatcherService.markDismissedForVisit()
        }
        finish()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (ScannerOverlayService.isRunning() || !Settings.canDrawOverlays(this)) {
            finish()
            return
        }
        isPromptActive = true
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(mpm.createScreenCaptureIntent())
    }

    override fun onDestroy() {
        isPromptActive = false
        super.onDestroy()
    }

    companion object {
        @Volatile
        var isPromptActive = false
    }
}
