package com.tcgpocket.scanner.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class PtcgpWatchControllerTest {
    private val ptcgp = PtcgpWatchController.PTCGP_PACKAGE
    private val scanner = PtcgpWatchController.SCANNER_PACKAGE
    private val launcher = "com.google.android.apps.nexuslauncher"

    @Test
    fun enteringPtcgpWhileStoppedPromptsOncePerVisit() {
        val ctrl = PtcgpWatchController()
        assertEquals(
            PtcgpWatchAction.PROMPT_START,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 1_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        ctrl.markDismissedForCurrentVisit()

        // Same visit or quick bounce (<500ms) should not re-prompt.
        assertEquals(
            PtcgpWatchAction.NONE,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 2_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.DISMISS_PROMPT,
            ctrl.onWindowPackageChanged(launcher, nowMs = 3_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.NONE,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 3_200L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )

        // Leaving for >=500ms resets dismissal so the next real open prompts again.
        assertEquals(
            PtcgpWatchAction.DISMISS_PROMPT,
            ctrl.onWindowPackageChanged(launcher, nowMs = 4_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.PROMPT_START,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 4_600L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
    }

    @Test
    fun leavingPtcgpWhileStoppedDismissesPendingPrompt() {
        val ctrl = PtcgpWatchController()
        assertEquals(
            PtcgpWatchAction.PROMPT_START,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 1_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.DISMISS_PROMPT,
            ctrl.onWindowPackageChanged(launcher, nowMs = 1_500L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
        // Subsequent launcher transitions stay NONE once no longer in PTCGP.
        assertEquals(
            PtcgpWatchAction.NONE,
            ctrl.onWindowPackageChanged(launcher, nowMs = 2_000L, isOverlayRunning = false, autoWatchEnabled = true, canPrompt = true),
        )
    }

    @Test
    fun switchingAwayAndBackControlsOverlayVisibilityAndStop() {
        val ctrl = PtcgpWatchController()
        assertEquals(
            PtcgpWatchAction.SHOW_OVERLAY,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 1_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.HIDE_OVERLAY_KEEP_ALIVE,
            ctrl.onWindowPackageChanged(scanner, nowMs = 2_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.HIDE_OVERLAY_AND_SCHEDULE_STOP,
            ctrl.onWindowPackageChanged(launcher, nowMs = 3_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.SHOW_OVERLAY,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 5_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
        )
    }

    @Test
    fun transientSystemWindowsAreIgnored() {
        val ctrl = PtcgpWatchController()
        ctrl.onWindowPackageChanged(ptcgp, nowMs = 1_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true)
        for (transient in PtcgpWatchController.IGNORED_TRANSIENT_PACKAGES) {
            assertEquals(
                PtcgpWatchAction.NONE,
                ctrl.onWindowPackageChanged(transient, nowMs = 2_000L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
            )
        }
        assertEquals(
            PtcgpWatchAction.NONE,
            ctrl.onWindowPackageChanged(null, nowMs = 2_500L, isOverlayRunning = true, autoWatchEnabled = true, canPrompt = true),
        )
    }

    @Test
    fun disabledAutoWatchNeverPromptsButStillHidesAndShows() {
        val ctrl = PtcgpWatchController()
        assertEquals(
            PtcgpWatchAction.NONE,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 1_000L, isOverlayRunning = false, autoWatchEnabled = false, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.SHOW_OVERLAY,
            ctrl.onWindowPackageChanged(ptcgp, nowMs = 2_000L, isOverlayRunning = true, autoWatchEnabled = false, canPrompt = true),
        )
        assertEquals(
            PtcgpWatchAction.HIDE_OVERLAY_AND_SCHEDULE_STOP,
            ctrl.onWindowPackageChanged(launcher, nowMs = 3_000L, isOverlayRunning = true, autoWatchEnabled = false, canPrompt = true),
        )
    }
}
