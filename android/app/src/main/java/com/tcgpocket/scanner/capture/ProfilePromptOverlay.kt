package com.tcgpocket.scanner.capture

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Non-focusable floating `[ Main ] [ Alt ] [ ✕ ]` bar shown at top-center while PTCGP loads.
 * Uses `FLAG_NOT_FOCUSABLE` so PTCGP keeps running and stays fully tappable underneath.
 */
class ProfilePromptOverlay(private val context: Context) {
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var rootView: View? = null

    val isShowing: Boolean
        get() = rootView != null

    fun show(
        isAltLastUsed: Boolean,
        onPick: (isAlt: Boolean) -> Unit,
        onDismiss: () -> Unit,
    ) {
        dismiss()
        val density = context.resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#F0171717", "#525252", cornerDp = 22f, strokeDp = 1.2f, density = density)
            setPadding(dp(7), dp(6), dp(7), dp(6))
            elevation = dp(8).toFloat()
        }

        val mainBtn = TextView(context).apply {
            text = "Main"
            textSize = 12.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#4ADE80"))
            gravity = Gravity.CENTER
            background = roundedBg(
                fillHex = if (!isAltLastUsed) "#3822C55E" else "#1A22C55E",
                strokeHex = if (!isAltLastUsed) "#22C55E" else "#6622C55E",
                cornerDp = 16f,
                strokeDp = if (!isAltLastUsed) 1.5f else 1f,
                density = density,
            )
            setPadding(dp(14), dp(7), dp(14), dp(7))
            setOnClickListener {
                dismiss()
                onPick(false)
            }
        }

        val altBtn = TextView(context).apply {
            text = "Alt"
            textSize = 12.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#FBBF24"))
            gravity = Gravity.CENTER
            background = roundedBg(
                fillHex = if (isAltLastUsed) "#38F59E0B" else "#1AF59E0B",
                strokeHex = if (isAltLastUsed) "#F59E0B" else "#66F59E0B",
                cornerDp = 16f,
                strokeDp = if (isAltLastUsed) 1.5f else 1f,
                density = density,
            )
            setPadding(dp(16), dp(7), dp(16), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { leftMargin = dp(6) }
            setOnClickListener {
                dismiss()
                onPick(true)
            }
        }

        val closeBtn = TextView(context).apply {
            text = "✕"
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#FDA4AF"))
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#24EF4444"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply { leftMargin = dp(6) }
            setOnClickListener {
                dismiss()
                onDismiss()
            }
        }

        bar.addView(mainBtn)
        bar.addView(altBtn)
        bar.addView(closeBtn)

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(42)
        }

        runCatching {
            windowManager.addView(bar, params)
            rootView = bar
        }
    }

    fun dismiss() {
        val view = rootView ?: return
        rootView = null
        runCatching { windowManager.removeView(view) }
    }

    private fun roundedBg(
        fillHex: String,
        strokeHex: String,
        cornerDp: Float,
        strokeDp: Float,
        density: Float,
    ): GradientDrawable = GradientDrawable().apply {
        setColor(Color.parseColor(fillHex))
        cornerRadius = cornerDp * density
        setStroke((strokeDp * density).toInt().coerceAtLeast(1), Color.parseColor(strokeHex))
    }
}
