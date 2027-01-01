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
import android.graphics.Typeface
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
import com.tcgpocket.scanner.R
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
import java.nio.ByteOrder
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
    private var profileBtn: TextView? = null
    private var pauseBtn: TextView? = null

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

    @Volatile
    private var isAutoHidden = false

    private val readerLock = Any()

    @Volatile
    private var isStopping = false

    private var captureW = 0
    private var captureH = 0
    private var captureDpi = 0
    private var reusableArgb: IntArray? = null
    private var reusableRowBytes: ByteArray? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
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
        isStopping = false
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

                override fun onCapturedContentVisibilityChanged(isVisible: Boolean) {
                    applyAutoHidden(!isVisible)
                }
            },
            mainHandler,
        )

        val metrics = DisplayMetrics()
        windowManager?.defaultDisplay?.getRealMetrics(metrics)
        captureW = metrics.widthPixels
        captureH = metrics.heightPixels
        captureDpi = metrics.densityDpi

        synchronized(readerLock) {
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
    }

    private fun stopProjection() {
        isStopping = true
        captureLoopJob?.cancel()
        captureLoopJob = null
        synchronized(readerLock) {
            virtualDisplay?.release()
            virtualDisplay = null
            imageReader?.close()
            imageReader = null
            mediaProjection?.stop()
            mediaProjection = null
            reusableArgb = null
            reusableRowBytes = null
        }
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

                if (cat == null || curState.isScanningPaused || isAutoHidden) {
                    if (curState.isScanningPaused || isAutoHidden) wasPaused = true
                    delay(if (isAutoHidden) 250L else SAMPLE_INTERVAL_MS)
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
                            if (confirmed && !frameResult.hasUnloadedPlaceholders) {
                                pageDone = true
                                app.syncEngine.setScanPhase(PillScanPhase.PAGE_DONE)
                            } else {
                                pageDone = false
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

    /**
     * Copies the latest ImageReader frame into a reusable IntArray (zero per-frame GC churn).
     * Uses a fast `IntBuffer` R<->B swap path when row stride is tightly packed.
     */
    private fun acquireLatestArgb(): IntArray? {
        synchronized(readerLock) {
            if (isStopping) return null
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
                val totalPx = w * h
                val out = reusableArgb?.takeIf { it.size == totalPx } ?: IntArray(totalPx).also { reusableArgb = it }
                buffer.rewind()

                if (pixelStride == 4 && rowStride == w * 4) {
                    buffer.order(ByteOrder.LITTLE_ENDIAN).asIntBuffer().get(out, 0, totalPx)
                    for (i in 0 until totalPx) {
                        val px = out[i]
                        out[i] = (px and 0xFF00FF00.toInt()) or
                            ((px and 0xFF) shl 16) or
                            ((px ushr 16) and 0xFF) or
                            0xFF000000.toInt()
                    }
                } else {
                    val rowBytes = reusableRowBytes?.takeIf { it.size >= rowStride }
                        ?: ByteArray(rowStride).also { reusableRowBytes = it }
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
                }
                out
            } catch (_: IllegalStateException) {
                null
            } catch (_: Exception) {
                null
            } finally {
                runCatching { image.close() }
            }
        }
    }

    private fun observeState() {
        stateObserverJob?.cancel()
        var lastVisualKey: Triple<Boolean, Boolean, Boolean>? = null
        stateObserverJob = scope.launch {
            app.syncEngine.state.collectLatest { st ->
                val isAlt = st.activeProfileLabel == "Alt"
                val isPaused = st.isScanningPaused
                val isPageDone = !isPaused && st.scanPhase == PillScanPhase.PAGE_DONE
                val visualKey = Triple(isAlt, isPaused, isPageDone)
                if (visualKey == lastVisualKey) return@collectLatest
                lastVisualKey = visualKey

                mainHandler.post {
                    val baseFill = if (isAlt) "#EB261C0A" else "#EB1C1C1C"
                    val ringHex = when {
                        isPaused -> "#F59E0B"
                        isPageDone -> "#22C55E"
                        isAlt -> "#80F59E0B"
                        else -> "#525252"
                    }
                    val pillFill = if (isPageDone) "#F00E2419" else baseFill

                    overlayRoot?.background = pillBg(pillFill, ringHex)

                    profileBtn?.text = if (isAlt) "A" else "M"
                    profileBtn?.setTextColor(Color.parseColor(if (isAlt) "#171717" else "#FFFFFF"))
                    profileBtn?.background = circleBg(
                        fillHex = if (isAlt) "#F59E0B" else "#262626",
                        strokeHex = ringHex,
                        strokeDp = 2f,
                    )

                    if (isPaused) {
                        pauseBtn?.text = "▶"
                        pauseBtn?.textSize = 10f
                        pauseBtn?.setTextColor(Color.parseColor("#FBBF24"))
                        pauseBtn?.background = circleBg("#33F59E0B", "#80F59E0B", 1f)
                    } else {
                        pauseBtn?.text = "❚❚"
                        pauseBtn?.textSize = 8.5f
                        pauseBtn?.setTextColor(Color.parseColor("#CBD5E1"))
                        pauseBtn?.background = circleBg("#1FFFFFFF", null, 0f)
                    }
                }
            }
        }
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
        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels
        fun dp(v: Int): Int = (v * density).toInt()

        val isAlt = app.sessionStore.isAltProfile
        val initialRing = if (isAlt) "#80F59E0B" else "#525252"

        // Ultra-compact ring-only mini pill: [ (M) ❚❚ ✕ ]
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg(if (isAlt) "#EB261C0A" else "#EB1C1C1C", initialRing)
            setPadding(dp(5), dp(4), dp(5), dp(4))
            elevation = dp(6).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        // Read-only profile avatar with 2dp color status ring (tap opens MainActivity)
        val pBtn = TextView(this).apply {
            text = if (isAlt) "A" else "M"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor(if (isAlt) "#171717" else "#FFFFFF"))
            gravity = Gravity.CENTER
            background = circleBg(
                fillHex = if (isAlt) "#F59E0B" else "#262626",
                strokeHex = initialRing,
                strokeDp = 2f,
            )
            layoutParams = LinearLayout.LayoutParams(dp(26), dp(26))
        }
        profileBtn = pBtn

        // Compact Pause / Resume circular chip
        val runBtn = TextView(this).apply {
            text = "❚❚"
            textSize = 8.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#CBD5E1"))
            gravity = Gravity.CENTER
            background = circleBg("#1FFFFFFF", null, 0f)
            layoutParams = LinearLayout.LayoutParams(dp(24), dp(24)).apply { leftMargin = dp(5) }
        }
        pauseBtn = runBtn

        // Compact Close circular chip
        val closeBtn = TextView(this).apply {
            text = "✕"
            textSize = 10f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#FDA4AF"))
            gravity = Gravity.CENTER
            background = circleBg("#1AEF4444", null, 0f)
            layoutParams = LinearLayout.LayoutParams(dp(24), dp(24)).apply { leftMargin = dp(4) }
        }

        pill.addView(pBtn)
        pill.addView(runBtn)
        pill.addView(closeBtn)

        val savedX = app.sessionStore.overlayX
        val savedY = app.sessionStore.overlayY
        val initX = if (savedX != Int.MIN_VALUE && savedX in dp(4)..(screenW - dp(60))) savedX else dp(16)
        val initY = if (savedY != Int.MIN_VALUE && savedY in dp(24)..(screenH - dp(60))) savedY else dp(34)

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initX
            y = initY
        }

        // Shared smooth drag-or-click handler so dragging works from ANY part of the mini pill
        val touchSlop = dp(6).toFloat()
        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        var dragging = false

        fun openMainApp() {
            startActivity(
                Intent(this@ScannerOverlayService, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }

        fun attachDragOrClick(view: View, onClick: (() -> Unit)? = null) {
            view.setOnTouchListener { v, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        startX = params.x
                        startY = params.y
                        touchX = event.rawX
                        touchY = event.rawY
                        dragging = false
                        if (onClick != null) v.alpha = 0.72f
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = event.rawX - touchX
                        val dy = event.rawY - touchY
                        if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                            dragging = true
                            v.alpha = 1f
                        }
                        if (dragging) {
                            val maxX = (screenW - pill.width - dp(4)).coerceAtLeast(dp(4))
                            val maxY = (screenH - pill.height - dp(24)).coerceAtLeast(dp(24))
                            params.x = (startX + dx.toInt()).coerceIn(dp(4), maxX)
                            params.y = (startY + dy.toInt()).coerceIn(dp(24), maxY)
                            wm.updateViewLayout(pill, params)
                            pill.post { refreshOverlayBounds() }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1f
                        if (dragging) {
                            app.sessionStore.overlayX = params.x
                            app.sessionStore.overlayY = params.y
                        } else {
                            onClick?.invoke()
                        }
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1f
                        true
                    }
                    else -> false
                }
            }
        }

        attachDragOrClick(pill)
        attachDragOrClick(pBtn) { openMainApp() } // read-only: opens main app, never swaps profile
        attachDragOrClick(runBtn) { app.syncEngine.togglePaused() }
        attachDragOrClick(closeBtn) {
            PtcgpWatcherService.markDismissedForVisit()
            stopSelf()
        }

        pill.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> refreshOverlayBounds() }
        wm.addView(pill, params)
        overlayRoot = pill
        pill.visibility = if (isAutoHidden) View.GONE else View.VISIBLE
        pill.post { refreshOverlayBounds() }
    }

    private fun applyAutoHidden(hidden: Boolean) {
        if (isAutoHidden == hidden) return
        isAutoHidden = hidden
        mainHandler.post {
            val root = overlayRoot ?: return@post
            root.visibility = if (hidden) View.GONE else View.VISIBLE
            if (hidden) {
                overlayBounds = null
            } else {
                root.post { refreshOverlayBounds() }
            }
        }
    }

    private fun removeOverlay() {
        overlayBounds = null
        overlayRoot?.let { runCatching { windowManager?.removeView(it) } }
        overlayRoot = null
    }

    private fun pillBg(fillHex: String, strokeHex: String?): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = 18f * resources.displayMetrics.density
            if (strokeHex != null) {
                setStroke((2f * resources.displayMetrics.density).toInt().coerceAtLeast(2), Color.parseColor(strokeHex))
            }
        }

    private fun circleBg(fillHex: String, strokeHex: String?, strokeDp: Float): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor(fillHex))
            if (strokeHex != null && strokeDp > 0f) {
                setStroke((strokeDp * resources.displayMetrics.density).toInt().coerceAtLeast(1), Color.parseColor(strokeHex))
            }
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
            .setSmallIcon(R.drawable.ic_stat_scanner)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopIntent)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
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
        private const val SAMPLE_INTERVAL_MS = 80L
        private const val MOTION_MAD_THRESHOLD = 7f
        private const val STATIONARY_MAD_THRESHOLD = 4.5f

        @Volatile
        private var activeInstance: ScannerOverlayService? = null

        fun isRunning(): Boolean = activeInstance?.mediaProjection != null

        fun setAutoHidden(hidden: Boolean) {
            activeInstance?.applyAutoHidden(hidden)
        }

        fun requestStop() {
            activeInstance?.let { svc -> svc.mainHandler.post { svc.stopSelf() } }
        }
    }
}
