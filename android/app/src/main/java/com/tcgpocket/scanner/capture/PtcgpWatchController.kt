package com.tcgpocket.scanner.capture

enum class PtcgpWatchAction {
    NONE,
    PROMPT_START,
    DISMISS_PROMPT,
    SHOW_OVERLAY,
    HIDE_OVERLAY_KEEP_ALIVE,
    HIDE_OVERLAY_AND_SCHEDULE_STOP,
}

/**
 * Pure state machine deciding how the scanner reacts to foreground window package transitions.
 * Kept free of Android framework dependencies for fast JVM unit testing.
 */
class PtcgpWatchController {
    private var inPtcgp = false
    private var dismissedForCurrentVisit = false
    private var leftPtcgpAtMs = 0L

    fun markDismissedForCurrentVisit() {
        dismissedForCurrentVisit = true
    }

    fun onWindowPackageChanged(
        pkg: String?,
        nowMs: Long,
        isOverlayRunning: Boolean,
        autoWatchEnabled: Boolean,
        canPrompt: Boolean,
    ): PtcgpWatchAction {
        if (pkg.isNullOrBlank() || pkg in IGNORED_TRANSIENT_PACKAGES) {
            return PtcgpWatchAction.NONE
        }

        if (pkg == PTCGP_PACKAGE) {
            if (!inPtcgp && leftPtcgpAtMs > 0L && nowMs - leftPtcgpAtMs >= DISMISS_RESET_DELAY_MS) {
                dismissedForCurrentVisit = false
            }
            inPtcgp = true
            leftPtcgpAtMs = 0L
            return when {
                isOverlayRunning -> PtcgpWatchAction.SHOW_OVERLAY
                autoWatchEnabled && canPrompt && !dismissedForCurrentVisit -> PtcgpWatchAction.PROMPT_START
                else -> PtcgpWatchAction.NONE
            }
        }

        val wasInPtcgp = inPtcgp
        if (inPtcgp) {
            inPtcgp = false
            leftPtcgpAtMs = nowMs
        }
        return if (isOverlayRunning) {
            if (pkg == SCANNER_PACKAGE) {
                PtcgpWatchAction.HIDE_OVERLAY_KEEP_ALIVE
            } else {
                PtcgpWatchAction.HIDE_OVERLAY_AND_SCHEDULE_STOP
            }
        } else if (wasInPtcgp) {
            PtcgpWatchAction.DISMISS_PROMPT
        } else {
            PtcgpWatchAction.NONE
        }
    }

    companion object {
        const val PTCGP_PACKAGE = "jp.pokemon.pokemontcgp"
        const val SCANNER_PACKAGE = "com.tcgpocket.scanner"
        const val AUTO_STOP_DELAY_MS = 3_000L
        const val DISMISS_RESET_DELAY_MS = 500L

        val IGNORED_TRANSIENT_PACKAGES = setOf(
            "com.android.systemui",
            "android",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.intentresolver",
            "com.google.android.inputmethod.latin",
            "com.samsung.android.honeyboard",
        )
    }
}
