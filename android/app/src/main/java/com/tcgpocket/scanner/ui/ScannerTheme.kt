package com.tcgpocket.scanner.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color

/**
 * Matches the hosted personal web tracker (`frontend/src/index.css` & `ProfileSwitch.tsx`):
 * - Neutral dark `#181818` background, `#1E1E1E` cards, `#262626` elevated surfaces, `#EBEBEB` text
 * - Main = crisp neutral white/charcoal button & subtle framing
 * - Alt  = unmistakable Amber (`#F59E0B`) border, tint, badge, and primary CTA
 */
object ScannerColors {
    val BgDeep = Color(0xFF181818)
    val SurfaceCard = Color(0xFF1E1E1E)
    val SurfaceElevated = Color(0xFF262626)
    val BorderSubtle = Color(0xFF333333)
    val TextPrimary = Color(0xFFEBEBEB)
    val TextSecondary = Color(0xFFA3A3A3)
    val TextMuted = Color(0xFF737373)
    val Emerald = Color(0xFF22C55E)
    val EmeraldContainer = Color(0xFF0F291E)
    val Amber = Color(0xFFF59E0B)
    val AmberContainer = Color(0xFF2A200D)
    val FoilText = Color(0xFFFCD34D)
    val FoilBg = Color(0xFF451A03)
    val Rose = Color(0xFFEF4444)
    val RoseDark = Color(0xFFDC2626)
    val RoseContainer = Color(0xFF3B1219)
}

data class ProfilePalette(
    val primary: Color,
    val onPrimary: Color,
    val bright: Color,
    val container: Color,
    val border: Color,
    val avatarBg: Color,
    val avatarText: Color,
    val badgeText: String,
    val title: String,
    val subtitle: String,
)

object ProfilePalettes {
    val Main = ProfilePalette(
        primary = Color(0xFFF5F5F5),
        onPrimary = Color(0xFF171717),
        bright = Color(0xFFEBEBEB),
        container = Color(0xFF242424),
        border = Color(0xFF525252),
        avatarBg = Color(0xFF404040),
        avatarText = Color.White,
        badgeText = "M",
        title = "Main",
        subtitle = "Main collection",
    )

    val Alt = ProfilePalette(
        primary = Color(0xFFF59E0B),
        onPrimary = Color(0xFF171717),
        bright = Color(0xFFFBBF24),
        container = Color(0xFF2A200D),
        border = Color(0x99F59E0B),
        avatarBg = Color(0xFFF59E0B),
        avatarText = Color(0xFF171717),
        badgeText = "A",
        title = "Alt",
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
        animationSpec = tween(durationMillis = 200),
        label = "themePrimary",
    )
    val onPrimary by animateColorAsState(
        targetValue = target.onPrimary,
        animationSpec = tween(durationMillis = 200),
        label = "themeOnPrimary",
    )
    val primaryContainer by animateColorAsState(
        targetValue = target.container,
        animationSpec = tween(durationMillis = 200),
        label = "themePrimaryContainer",
    )
    val secondary by animateColorAsState(
        targetValue = target.bright,
        animationSpec = tween(durationMillis = 200),
        label = "themeSecondary",
    )

    val scheme = darkColorScheme(
        primary = primary,
        onPrimary = onPrimary,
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
