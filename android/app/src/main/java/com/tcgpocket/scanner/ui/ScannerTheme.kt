package com.tcgpocket.scanner.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color

object ScannerColors {
    val BgDeep = Color(0xFF0B1120)
    val SurfaceCard = Color(0xFF131C2E)
    val SurfaceElevated = Color(0xFF1C2740)
    val BorderSubtle = Color(0xFF2A3854)
    val TextPrimary = Color(0xFFF8FAFC)
    val TextSecondary = Color(0xFF94A3B8)
    val Emerald = Color(0xFF22C55E)
    val EmeraldContainer = Color(0xFF0F291E)
    val Amber = Color(0xFFF59E0B)
    val AmberContainer = Color(0xFF332109)
    val FoilText = Color(0xFFFCD34D)
    val FoilBg = Color(0xFF451A03)
    val Rose = Color(0xFFEF4444)
    val RoseDark = Color(0xFFDC2626)
    val RoseContainer = Color(0xFF3B1219)
}

data class ProfilePalette(
    val primary: Color,
    val bright: Color,
    val container: Color,
    val border: Color,
    val badgeText: String,
    val title: String,
    val subtitle: String,
)

object ProfilePalettes {
    val Main = ProfilePalette(
        primary = Color(0xFF2563EB),
        bright = Color(0xFF60A5FA),
        container = Color(0xFF102347),
        border = Color(0xFF3B82F6),
        badgeText = "M",
        title = "MAIN",
        subtitle = "Main account",
    )

    val Alt = ProfilePalette(
        primary = Color(0xFF7C3AED),
        bright = Color(0xFFC084FC),
        container = Color(0xFF231245),
        border = Color(0xFFA855F7),
        badgeText = "A",
        title = "ALT",
        subtitle = "Private Space",
    )

    fun forProfile(isAlt: Boolean): ProfilePalette = if (isAlt) Alt else Main
}

@Composable
fun ScannerTheme(
    isAlt: Boolean,
    content: @Composable () -> Unit,
) {
    val target = ProfilePalettes.forProfile(isAlt)
    val primary by animateColorAsState(
        targetValue = target.primary,
        animationSpec = tween(durationMillis = 220),
        label = "themePrimary",
    )
    val primaryContainer by animateColorAsState(
        targetValue = target.container,
        animationSpec = tween(durationMillis = 220),
        label = "themePrimaryContainer",
    )
    val secondary by animateColorAsState(
        targetValue = target.bright,
        animationSpec = tween(durationMillis = 220),
        label = "themeSecondary",
    )

    val scheme = darkColorScheme(
        primary = primary,
        onPrimary = Color.White,
        primaryContainer = primaryContainer,
        onPrimaryContainer = ScannerColors.TextPrimary,
        secondary = secondary,
        onSecondary = ScannerColors.BgDeep,
        background = ScannerColors.BgDeep,
        onBackground = ScannerColors.TextPrimary,
        surface = ScannerColors.SurfaceCard,
        onSurface = ScannerColors.TextPrimary,
        surfaceVariant = ScannerColors.SurfaceElevated,
        onSurfaceVariant = ScannerColors.TextSecondary,
        outline = ScannerColors.BorderSubtle,
        outlineVariant = ScannerColors.BorderSubtle,
        error = ScannerColors.Rose,
        onError = Color.White,
        errorContainer = ScannerColors.RoseContainer,
        onErrorContainer = Color(0xFFFECACA),
    )

    MaterialTheme(
        colorScheme = scheme,
        content = content,
    )
}
