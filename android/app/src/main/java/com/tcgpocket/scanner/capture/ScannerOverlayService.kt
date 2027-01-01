package com.tcgpocket.scanner.capture

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.tcgpocket.scanner.MainActivity
import com.tcgpocket.scanner.ScannerApp
import com.tcgpocket.scanner.sync.PillScanPhase
import com.tcgpocket.scanner.vision.BadgeScanner
import com.tcgpocket.scanner.vision.CardCandidate
import com.tcgpocket.scanner.vision.CardCatalog
import com.tcgpocket.scanner.vision.DigitRecognizer
import com.tcgpocket.scanner.vision.DigitResult
import com.tcgpocket.scanner.vision.ScanLayout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * Foreground MediaProjection service + lightweight draggable floating overlay pill.
 *
 * Android 14–17 requirement: `startForeground(..., FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)`
 * MUST run before calling `getMediaProjection()`.
 */
class ScannerOverlayService : Service() {
    private val app: ScannerApp get() = application as ScannerApp
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val mainHandler = Handler(Looper.getMainLooper())

    private var windowManager: WindowManager? = null
    private var overlayRoot: LinearLayout? = null
    private var pillView: LinearLayout? = null
    private var profileBtn: TextView? = null
    private var pauseBtn: TextView? = null
    private var statusText: TextView? = null
    private var toastRow: LinearLayout? = null
    private var toastText: TextView? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var digitRecognizer: DigitRecognizer? = null
    private var catalog: CardCatalog? = null
    private var captureLoopJob: Job? = null
    private var stateObserverJob: Job? = null
    private var prevMotionThumb: ByteArray? = null

    @Volatile
    private var overlayBounds: IntArray? = null

    private var captureW = 0
    private var captureH = 0
    private var captureDpi = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        digitRecognizer = DigitRecognizer()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        // 1. MUST enter foreground with MEDIA_PROJECTION type before calling getMediaProjection().
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIF_ID, notification)
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        val data: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        if (resultCode != Activity.RESULT_OK || data == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        startProjection(resultCode, data)
        showOverlay()
        app.debugRecorder.startSession()
        app.syncEngine.setOverlayRunning(true)

        scope.launch {
            catalog = app.getCatalog()
            app.syncEngine.refreshCollection(force = false)
            startCaptureLoop()
        }
        observeState()

        return START_NOT_STICKY
    }

    @Suppress("DEPRECATION")
    private fun startProjection(resultCode: Int, data: Intent) {
        stopProjection()
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mpm.getMediaProjection(resultCode, data) ?: run {
            stopSelf()
            return
        }
        mediaProjection = projection
        projection.registerCallback(
            object : MediaProjection.Callback() {
                override fun onStop() {
                    mainHandler.post { stopSelf() }
                }
            },
            mainHandler,
        )

        val metrics = DisplayMetrics()
        windowManager?.defaultDisplay?.getRealMetrics(metrics)
        captureW = metrics.widthPixels
        captureH = metrics.heightPixels
        captureDpi = metrics.densityDpi

        val reader = ImageReader.newInstance(captureW, captureH, PixelFormat.RGBA_8888, 2)
        imageReader = reader
        virtualDisplay = projection.createVirtualDisplay(
            "TcgPocketScanner",
            captureW,
            captureH,
            captureDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            null,
        )
    }

    private fun stopProjection() {
        captureLoopJob?.cancel()
        captureLoopJob = null
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        mediaProjection?.stop()
        mediaProjection = null
    }

    private fun startCaptureLoop() {
        captureLoopJob?.cancel()
        captureLoopJob = scope.launch {
            val recognizer = digitRecognizer ?: return@launch
            var pageDone = false
            var lastProfile = app.syncEngine.state.value.activeProfileLabel
            var wasPaused = false

            while (isActive) {
                val loopStart = SystemClock.elapsedRealtime()
                val curState = app.syncEngine.state.value
                val cat = catalog

                if (cat == null || curState.isScanningPaused) {
                    if (curState.isScanningPaused) wasPaused = true
                    delay(SAMPLE_INTERVAL_MS)
                    continue
                }
                if (wasPaused || curState.activeProfileLabel != lastProfile) {
                    wasPaused = false
                    lastProfile = curState.activeProfileLabel
                    pageDone = false
                }

                val argb = acquireLatestArgb()
                if (argb != null) {
                    val thumb = BadgeScanner.computeMotionThumbnail(argb, captureW, captureH, overlayBounds)
                    val mad = BadgeScanner.motionMad(prevMotionThumb, thumb)
                    prevMotionThumb = thumb

                    if (mad > MOTION_MAD_THRESHOLD) {
                        pageDone = false
                        app.syncEngine.setScanPhase(PillScanPhase.MOVING)
                    } else if (pageDone && mad < STATIONARY_MAD_THRESHOLD) {
                        app.syncEngine.setScanPhase(PillScanPhase.PAGE_DONE)
                    } else {
                        if (mad >= STATIONARY_MAD_THRESHOLD) {
                            pageDone = false
                        }
                        val expFilter = app.sessionStore.expansionFilter
                        val frameResult = BadgeScanner.scanFrame(
                            argb,
                            captureW,
                            captureH,
                            cat,
                            expFilter,
                            overlayBounds,
                            recognizer,
                        )
                        if (frameResult.layout == ScanLayout.NONE || frameResult.candidates.isEmpty()) {
                            app.syncEngine.setScanPhase(
                                if (mad >= STATIONARY_MAD_THRESHOLD) PillScanPhase.MOVING else PillScanPhase.IDLE,
                            )
                        } else {
                            val recognized = frameResult.candidates.map { it to it.digitResult }
                            val confirmed = app.syncEngine.processRecognizedFrame(
                                argb = argb,
                                width = captureW,
                                height = captureH,
                                layout = frameResult.layout,
                                elapsedMs = frameResult.elapsedMs,
                                recognized = recognized,
                            )
                            if (confirmed) {
                                pageDone = true
                                app.syncEngine.setScanPhase(PillScanPhase.PAGE_DONE)
                            } else {
                                app.syncEngine.setScanPhase(PillScanPhase.SCANNING)
                            }
                        }
                    }
                }

                val elapsed = SystemClock.elapsedRealtime() - loopStart
                delay(maxOf(20L, SAMPLE_INTERVAL_MS - elapsed))
            }
        }
    }

    /** Copies the latest ImageReader frame respecting `rowStride` and `pixelStride` padding. */
    private fun acquireLatestArgb(): IntArray? {
        val reader = imageReader ?: return null
        val image = try {
            reader.acquireLatestImage()
        } catch (_: Exception) {
            null
        } ?: return null

        return try {
            val plane = image.planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val w = image.width
            val h = image.height
            val rowBytes = ByteArray(rowStride)
            val out = IntArray(w * h)
            buffer.rewind()
            for (y in 0 until h) {
                val readLen = minOf(rowStride, buffer.remaining())
                if (readLen <= 0) break
                buffer.get(rowBytes, 0, readLen)
                val dstOff = y * w
                var bytePos = 0
                for (x in 0 until w) {
                    val r = rowBytes[bytePos].toInt() and 0xFF
                    val g = rowBytes[bytePos + 1].toInt() and 0xFF
                    val b = rowBytes[bytePos + 2].toInt() and 0xFF
                    out[dstOff + x] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
                    bytePos += pixelStride
                }
            }
            out
        } finally {
            image.close()
        }
    }

    private fun observeState() {
        stateObserverJob?.cancel()
        stateObserverJob = scope.launch {
            app.syncEngine.state.collectLatest { st ->
                mainHandler.post {
                    val isAlt = st.activeProfileLabel == "Alt"
                    profileBtn?.text = if (isAlt) "A" else "M"
                    profileBtn?.background = roundedBg(if (isAlt) "#7C3AED" else "#2563EB", 12f)

                    val baseFill = if (isAlt) "#E61B1130" else "#E60F172A"
                    val baseBorder = if (isAlt) "#88A855F7" else "#663B82F6"
                    val scanBorder = if (isAlt) "#A855F7" else "#38BDF8"

                    when {
                        st.isScanningPaused -> {
                            pauseBtn?.text = "▶"
                            pauseBtn?.setTextColor(Color.parseColor("#FBBF24"))
                            pillView?.background = pillBg(baseFill, baseBorder)
                        }
                        st.scanPhase == PillScanPhase.PAGE_DONE -> {
                            pauseBtn?.text = "●"
                            pauseBtn?.setTextColor(Color.parseColor("#22C55E"))
                            pillView?.background = pillBg("#E60F291E", "#22C55E")
                        }
                        st.scanPhase == PillScanPhase.SCANNING -> {
                            pauseBtn?.text = "●"
                            pauseBtn?.setTextColor(Color.parseColor(scanBorder))
                            pillView?.background = pillBg(baseFill, scanBorder)
                        }
                        st.scanPhase == PillScanPhase.MOVING -> {
                            pauseBtn?.text = "●"
                            pauseBtn?.setTextColor(Color.parseColor("#F59E0B"))
                            pillView?.background = pillBg(baseFill, baseBorder)
                        }
                        else -> {
                            pauseBtn?.text = "●"
                            pauseBtn?.setTextColor(Color.parseColor("#9CA3AF"))
                            pillView?.background = pillBg(baseFill, baseBorder)
                        }
                    }

                    statusText?.text = when {
                        st.isScanningPaused -> "Paused"
                        st.ambiguousQueue.isNotEmpty() -> "${st.ambiguousQueue.size}?"
                        st.scanPhase == PillScanPhase.PAGE_DONE -> "Done"
                        st.scanPhase == PillScanPhase.SCANNING -> "Scan"
                        st.scanPhase == PillScanPhase.MOVING -> "Scroll"
                        else -> "Idle"
                    }

                    val toast = st.lastToast
                    val age = System.currentTimeMillis() - st.lastToastTimeMs
                    if (toast != null && age < TOAST_DURATION_MS) {
                        toastText?.text = toast
                        toastRow?.visibility = View.VISIBLE
                        overlayRoot?.post { refreshOverlayBounds() }
                        mainHandler.removeCallbacks(hideToastRunnable)
                        mainHandler.postDelayed(hideToastRunnable, TOAST_DURATION_MS - age)
                    } else {
                        toastRow?.visibility = View.GONE
                        overlayRoot?.post { refreshOverlayBounds() }
                    }
                }
            }
        }
    }

    private val hideToastRunnable = Runnable {
        toastRow?.visibility = View.GONE
        overlayRoot?.post { refreshOverlayBounds() }
    }

    private fun refreshOverlayBounds() {
        val root = overlayRoot ?: run {
            overlayBounds = null
            return
        }
        if (root.width <= 0 || root.height <= 0) return
        val loc = IntArray(2)
        root.getLocationOnScreen(loc)
        overlayBounds = intArrayOf(loc[0], loc[1], loc[0] + root.width, loc[1] + root.height)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun showOverlay() {
        removeOverlay()
        val wm = windowManager ?: return
        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.START
        }

        val isAlt = app.sessionStore.isAltProfile
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg(
                if (isAlt) "#E61B1130" else "#E60F172A",
                if (isAlt) "#88A855F7" else "#663B82F6",
            )
            setPadding(dp(6), dp(5), dp(8), dp(5))
            elevation = dp(6).toFloat()
        }
        pillView = pill

        val pBtn = TextView(this).apply {
            text = if (app.sessionStore.isAltProfile) "A" else "M"
            textSize = 13f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = roundedBg(if (app.sessionStore.isAltProfile) "#7C3AED" else "#2563EB", 12f)
            layoutParams = LinearLayout.LayoutParams(dp(28), dp(28)).apply { rightMargin = dp(6) }
        }
        profileBtn = pBtn

        val runBtn = TextView(this).apply {
            text = "●"
            textSize = 14f
            setTextColor(Color.parseColor("#34D399"))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(26), dp(28)).apply { rightMargin = dp(4) }
            setOnClickListener { app.syncEngine.togglePaused() }
        }
        pauseBtn = runBtn

        val status = TextView(this).apply {
            text = "Idle"
            textSize = 12f
            minWidth = dp(46)
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setPadding(dp(2), 0, dp(6), 0)
            setOnClickListener {
                startActivity(
                    Intent(this@ScannerOverlayService, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                )
            }
        }
        statusText = status

        val closeBtn = TextView(this).apply {
            text = "✕"
            textSize = 13f
            setTextColor(Color.parseColor("#FCA5A5"))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(24), dp(28))
            setOnClickListener { stopSelf() }
        }

        pill.addView(pBtn)
        pill.addView(runBtn)
        pill.addView(status)
        pill.addView(closeBtn)

        val tRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#EE064E3B", 14f)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(4) }
        }
        val tText = TextView(this).apply {
            textSize = 11f
            setTextColor(Color.WHITE)
            setPadding(0, 0, dp(8), 0)
        }
        val undoBtn = TextView(this).apply {
            text = "Undo"
            textSize = 11f
            setTextColor(Color.parseColor("#FDE68A"))
            setOnClickListener { scope.launch { app.syncEngine.undoLastBatch() } }
        }
        tRow.addView(tText)
        tRow.addView(undoBtn)
        toastRow = tRow
        toastText = tText

        root.addView(pill)
        root.addView(tRow)

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = dp(16)
            y = dp(34) // sits cleanly above the card grid header
        }

        // Allow dragging the pill anywhere on screen
        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        var dragging = false
        pill.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x
                    startY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    dragging = false
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - touchX
                    val dy = event.rawY - touchY
                    if (abs(dx) > 8f || abs(dy) > 8f) {
                        dragging = true
                        params.x = startX + dx.toInt()
                        params.y = startY + dy.toInt()
                        wm.updateViewLayout(root, params)
                        root.post { refreshOverlayBounds() }
                    }
                    dragging
                }
                else -> dragging
            }
        }

        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> refreshOverlayBounds() }
        wm.addView(root, params)
        overlayRoot = root
        root.post { refreshOverlayBounds() }
    }

    private fun removeOverlay() {
        mainHandler.removeCallbacks(hideToastRunnable)
        overlayBounds = null
        overlayRoot?.let { runCatching { windowManager?.removeView(it) } }
        overlayRoot = null
    }

    private fun pillBg(fillHex: String, strokeHex: String?): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = 24f * resources.displayMetrics.density
            if (strokeHex != null) {
                setStroke((1.5f * resources.displayMetrics.density).toInt().coerceAtLeast(1), Color.parseColor(strokeHex))
            }
        }

    private fun roundedBg(hex: String, radiusDp: Float): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(hex))
            cornerRadius = radiusDp * resources.displayMetrics.density
        }

    private fun createNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(CHANNEL_ID, "TCG Pocket Scanner", NotificationManager.IMPORTANCE_LOW)
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, ScannerOverlayService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val profileLabel = if (app.sessionStore.isAltProfile) "ALT" else "MAIN"
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("TCG Pocket Scanner active")
            .setContentText("Watching cards for $profileLabel")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopIntent)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        app.syncEngine.setOverlayRunning(false)
        stopProjection()
        removeOverlay()
        stateObserverJob?.cancel()
        digitRecognizer?.close()
        digitRecognizer = null
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val ACTION_STOP = "com.tcgpocket.scanner.STOP"
        private const val CHANNEL_ID = "scanner_overlay"
        private const val NOTIF_ID = 42
        private const val SAMPLE_INTERVAL_MS = 120L
        private const val MOTION_MAD_THRESHOLD = 7f
        private const val STATIONARY_MAD_THRESHOLD = 4.5f
        private const val TOAST_DURATION_MS = 4500L
    }
}
