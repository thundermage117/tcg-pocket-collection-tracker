package com.tcgpocket.scanner

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color as AndroidColor
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.tcgpocket.scanner.capture.PtcgpWatcherService
import com.tcgpocket.scanner.capture.ScannerOverlayService
import com.tcgpocket.scanner.data.DebugCaptureMode
import com.tcgpocket.scanner.data.SessionStore
import com.tcgpocket.scanner.data.UrlValidator
import com.tcgpocket.scanner.ui.ProfilePalette
import com.tcgpocket.scanner.ui.ProfilePalettes
import com.tcgpocket.scanner.ui.ScannerColors
import com.tcgpocket.scanner.ui.ScannerTheme
import com.tcgpocket.scanner.ui.TwaLauncher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun openTracker(context: Context, url: String) = TwaLauncher.openTracker(context, url)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        val app = application as ScannerApp
        setContent {
            var isAltTheme by remember { mutableStateOf(app.sessionStore.isAltProfile) }
            ScannerTheme(isAlt = isAltTheme) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = ScannerColors.BgDeep,
                ) {
                    ScannerControlScreen(
                        app = app,
                        isAlt = isAltTheme,
                        onAltChanged = { isAltTheme = it },
                    )
                }
            }
        }
    }
}

@Composable
private fun ScannerControlScreen(
    app: ScannerApp,
    isAlt: Boolean,
    onAltChanged: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val uiState by app.syncEngine.state.collectAsState()
    val activePalette = ProfilePalettes.forProfile(isAlt)

    var signedInEmail by remember { mutableStateOf(app.sessionStore.getAuthSession()?.email) }
    var emailInput by remember { mutableStateOf(signedInEmail.orEmpty()) }
    var otpInput by remember { mutableStateOf("") }
    var otpSent by remember { mutableStateOf(false) }
    var authBusy by remember { mutableStateOf(false) }
    var authError by remember { mutableStateOf<String?>(null) }

    var showConfig by remember { mutableStateOf(app.sessionStore.supabaseUrl.isBlank() || app.sessionStore.supabaseAnonKey.isBlank()) }
    var settingsExpanded by remember { mutableStateOf(false) }
    var supaUrl by remember { mutableStateOf(app.sessionStore.supabaseUrl) }
    var supaKey by remember { mutableStateOf(app.sessionStore.supabaseAnonKey) }
    var catalogUrl by remember { mutableStateOf(app.sessionStore.catalogBaseUrl) }

    var selectedExp by remember { mutableStateOf(app.sessionStore.expansionFilter) }
    var expansions by remember { mutableStateOf<List<String>>(emptyList()) }
    var expMenuOpen by remember { mutableStateOf(false) }

    var debugMode by remember { mutableStateOf(app.sessionStore.debugMode) }
    var debugBytes by remember { mutableLongStateOf(app.debugRecorder.totalBytes()) }
    var catalogMessage by remember { mutableStateOf<String?>(null) }

    var autoWatchEnabled by remember { mutableStateOf(app.sessionStore.autoWatchPtcgp) }
    var watcherPermGranted by remember { mutableStateOf(PtcgpWatcherService.isEnabledInSettings(context)) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val obs = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                watcherPermGranted = PtcgpWatcherService.isEnabledInSettings(context)
                onAltChanged(app.sessionStore.isAltProfile)
            }
        }
        lifecycleOwner.lifecycle.addObserver(obs)
        onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
    }

    LaunchedEffect(Unit) {
        val cat = app.getCatalog()
        expansions = cat.expansions.sorted()
        if (signedInEmail != null) {
            app.syncEngine.refreshCollection(force = false)
        }
        launch {
            app.refreshCatalogIfStale().onSuccess { refreshedCount ->
                if (refreshedCount != null) {
                    expansions = app.getCatalog().expansions.sorted()
                    catalogMessage = "Auto-updated ($refreshedCount hashes)"
                }
            }
        }
    }

    val notifPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }

    val mediaProjectionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val svc = Intent(context, ScannerOverlayService::class.java)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_CODE, result.resultCode)
                .putExtra(ScannerOverlayService.EXTRA_RESULT_DATA, result.data)
            ContextCompat.startForegroundService(context, svc)
        }
    }

    fun startOverlayFlow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (!Settings.canDrawOverlays(context)) {
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")),
            )
            return
        }
        val mpm = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val captureIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        } else {
            mpm.createScreenCaptureIntent()
        }
        mediaProjectionLauncher.launch(captureIntent)
    }

    fun selectProfile(nextIsAlt: Boolean) {
        if (isAlt == nextIsAlt) return
        onAltChanged(nextIsAlt)
        app.sessionStore.isAltProfile = nextIsAlt
        scope.launch { app.syncEngine.refreshCollection(force = true) }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ScannerColors.BgDeep)
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // 1. Compact Top Bar
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    "TCG Pocket Scanner",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = ScannerColors.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "Live Collection Sync",
                    style = MaterialTheme.typography.bodySmall,
                    color = ScannerColors.TextSecondary,
                )
            }
            if (signedInEmail != null) {
                StatusChip(isLive = uiState.isOverlayRunning)
            }
        }

        if (signedInEmail == null) {
            // Sign-In View
            Spacer(modifier = Modifier.height(12.dp))
            CardSurface(borderColor = ScannerColors.BorderSubtle) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text(
                                "Sign in",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = ScannerColors.TextPrimary,
                            )
                            Text(
                                "Connect your Supabase tracker account",
                                style = MaterialTheme.typography.bodySmall,
                                color = ScannerColors.TextSecondary,
                            )
                        }
                        TextButton(onClick = { showConfig = !showConfig }) {
                            Text(if (showConfig) "Hide config" else "Config")
                        }
                    }

                    AnimatedVisibility(visible = showConfig) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            DarkTextField(
                                value = supaUrl,
                                onValueChange = { supaUrl = it; app.sessionStore.supabaseUrl = it },
                                label = "Supabase URL",
                            )
                            DarkTextField(
                                value = supaKey,
                                onValueChange = { supaKey = it; app.sessionStore.supabaseAnonKey = it },
                                label = "Supabase Anon Key",
                            )
                            HorizontalDivider(color = ScannerColors.BorderSubtle)
                        }
                    }

                    DarkTextField(
                        value = emailInput,
                        onValueChange = { emailInput = it },
                        label = "Email address",
                    )
                    if (otpSent) {
                        DarkTextField(
                            value = otpInput,
                            onValueChange = { otpInput = it.filter(Char::isDigit).take(8) },
                            label = "6-digit OTP code",
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Button(
                            enabled = !authBusy && emailInput.isNotBlank(),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.height(48.dp).weight(1f),
                            onClick = {
                                authBusy = true
                                authError = null
                                scope.launch {
                                    runCatching { app.supabaseClient.sendOtp(emailInput) }
                                        .onSuccess { otpSent = true }
                                        .onFailure { authError = it.message }
                                    authBusy = false
                                }
                            },
                        ) {
                            Text(
                                if (otpSent) "Resend Code" else "Send Login Code",
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        if (otpSent) {
                            Button(
                                enabled = !authBusy && otpInput.length >= 6,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = ScannerColors.Emerald),
                                modifier = Modifier.height(48.dp).weight(1f),
                                onClick = {
                                    authBusy = true
                                    authError = null
                                    scope.launch {
                                        runCatching { app.supabaseClient.verifyOtp(emailInput, otpInput) }
                                            .onSuccess { session ->
                                                signedInEmail = session.email
                                                otpSent = false
                                                otpInput = ""
                                                app.syncEngine.refreshCollection(force = true)
                                            }
                                            .onFailure { authError = it.message }
                                        authBusy = false
                                    }
                                },
                            ) {
                                Text("Verify & Sign In", color = ScannerColors.BgDeep, fontWeight = FontWeight.Bold)
                            }
                        }
                    }

                    authError?.let { ErrorBanner(it) }
                }
            }
        } else {
            // 2. Unmistakable Active Profile Selector Card
            CardSurface(borderColor = activePalette.border.copy(alpha = 0.45f)) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "ACTIVE PROFILE",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 1.sp,
                            color = ScannerColors.TextSecondary,
                        )
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "${uiState.collectionCount} tracked",
                                style = MaterialTheme.typography.labelSmall,
                                color = ScannerColors.TextSecondary,
                            )
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = ScannerColors.SurfaceElevated,
                                border = BorderStroke(1.dp, ScannerColors.BorderSubtle),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable(enabled = !uiState.isSyncing) {
                                        scope.launch { app.syncEngine.refreshCollection(force = true) }
                                    },
                            ) {
                                Text(
                                    if (uiState.isSyncing) "Syncing…" else "↻ Sync",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ScannerColors.TextPrimary,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                )
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        ProfileTile(
                            palette = ProfilePalettes.Main,
                            selected = !isAlt,
                            onClick = { selectProfile(false) },
                            modifier = Modifier.weight(1f),
                        )
                        ProfileTile(
                            palette = ProfilePalettes.Alt,
                            selected = isAlt,
                            onClick = { selectProfile(true) },
                            modifier = Modifier.weight(1f),
                        )
                    }

                    // Target confirmation banner
                    val targetEmail = if (isAlt) "alt:$signedInEmail" else signedInEmail!!
                    val bannerBg by animateColorAsState(
                        targetValue = activePalette.container.copy(alpha = 0.85f),
                        animationSpec = tween(220),
                        label = "bannerBg",
                    )
                    val bannerBorder by animateColorAsState(
                        targetValue = activePalette.border.copy(alpha = 0.55f),
                        animationSpec = tween(220),
                        label = "bannerBorder",
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(bannerBg)
                            .border(1.dp, bannerBorder, RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(activePalette.bright),
                        )
                        Text(
                            if (isAlt) {
                                "Editing Alt collection · saves to $targetEmail"
                            } else {
                                "Editing Main collection ($targetEmail)"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = ScannerColors.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            // 3. Scanner Control Hero Card
            CardSurface(borderColor = ScannerColors.BorderSubtle) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (!uiState.isOverlayRunning) {
                        val ctaColor by animateColorAsState(
                            targetValue = activePalette.primary,
                            animationSpec = tween(200),
                            label = "ctaColor",
                        )
                        val ctaTextColor by animateColorAsState(
                            targetValue = activePalette.onPrimary,
                            animationSpec = tween(200),
                            label = "ctaTextColor",
                        )
                        Button(
                            onClick = { startOverlayFlow() },
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = ctaColor,
                                contentColor = ctaTextColor,
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                        ) {
                            Text(
                                "Start Scanner · ${activePalette.title}",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = ctaTextColor,
                            )
                        }
                    } else {
                        Button(
                            onClick = {
                                context.startService(
                                    Intent(context, ScannerOverlayService::class.java)
                                        .setAction(ScannerOverlayService.ACTION_STOP),
                                )
                            },
                            shape = RoundedCornerShape(14.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = ScannerColors.RoseDark),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(52.dp),
                        ) {
                            Text(
                                "Stop Floating Scanner",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = Color.White,
                            )
                        }
                    }

                    // 3-column session metrics
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        MetricTile(
                            label = "Frames",
                            value = uiState.framesScanned.toString(),
                            valueColor = ScannerColors.TextPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        MetricTile(
                            label = "Cards seen",
                            value = uiState.cardsObserved.toString(),
                            valueColor = ScannerColors.TextPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        MetricTile(
                            label = "Auto-synced",
                            value = uiState.recentDiffs.size.toString(),
                            valueColor = if (uiState.recentDiffs.isNotEmpty()) ScannerColors.Emerald else ScannerColors.TextPrimary,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    // Clean inline Set filter row
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "Filter expansion",
                            style = MaterialTheme.typography.bodyMedium,
                            color = ScannerColors.TextSecondary,
                        )
                        Box {
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = ScannerColors.SurfaceElevated,
                                border = BorderStroke(1.dp, ScannerColors.BorderSubtle),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { expMenuOpen = true },
                            ) {
                                Text(
                                    "${selectedExp ?: "All expansions"} ▾",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ScannerColors.TextPrimary,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                                )
                            }
                            DropdownMenu(
                                expanded = expMenuOpen,
                                onDismissRequest = { expMenuOpen = false },
                                modifier = Modifier.background(ScannerColors.SurfaceElevated),
                            ) {
                                DropdownMenuItem(
                                    text = { Text("All expansions", color = ScannerColors.TextPrimary) },
                                    onClick = {
                                        selectedExp = null
                                        app.sessionStore.expansionFilter = null
                                        expMenuOpen = false
                                    },
                                )
                                expansions.forEach { exp ->
                                    DropdownMenuItem(
                                        text = { Text(exp, color = ScannerColors.TextPrimary) },
                                        onClick = {
                                            selectedExp = exp
                                            app.sessionStore.expansionFilter = exp
                                            expMenuOpen = false
                                        },
                                    )
                                }
                            }
                        }
                    }

                    HorizontalDivider(color = ScannerColors.BorderSubtle)

                    // Auto-open with PTCGP row
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                Text(
                                    "Auto-open with PTCGP",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = ScannerColors.TextPrimary,
                                )
                                Text(
                                    when {
                                        !watcherPermGranted -> "Auto-prompt on open · auto-hide & stop on exit"
                                        autoWatchEnabled -> "Active · Main/Alt bar on open, stops on exit"
                                        else -> "Paused · use Start Scanner manually"
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ScannerColors.TextSecondary,
                                )
                            }
                            if (watcherPermGranted) {
                                Switch(
                                    checked = autoWatchEnabled,
                                    onCheckedChange = {
                                        autoWatchEnabled = it
                                        app.sessionStore.autoWatchPtcgp = it
                                    },
                                    colors = SwitchDefaults.colors(
                                        checkedThumbColor = Color.White,
                                        checkedTrackColor = activePalette.primary,
                                    ),
                                )
                            } else {
                                OutlinedButton(
                                    onClick = {
                                        context.startActivity(
                                            Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                        )
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, activePalette.bright.copy(alpha = 0.7f)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                ) {
                                    Text(
                                        "Enable",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = activePalette.bright,
                                    )
                                }
                            }
                        }
                        if (!watcherPermGranted) {
                            Text(
                                "If greyed out: App Info → ⋮ → Allow restricted settings",
                                style = MaterialTheme.typography.labelSmall,
                                color = ScannerColors.TextSecondary.copy(alpha = 0.75f),
                            )
                        }
                    }

                    uiState.lastError?.let {
                        ErrorBanner(
                            message = it,
                            onRetry = { scope.launch { app.syncEngine.refreshCollection(force = true) } },
                        )
                    }

                    OutlinedButton(
                        onClick = { openTracker(context, catalogUrl.ifBlank { SessionStore.DEFAULT_TRACKER_URL }) },
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, ScannerColors.BorderSubtle),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            "Open Web Tracker ↗",
                            color = ScannerColors.TextPrimary,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }

            // 4. Ambiguous Queue Card (only when non-empty)
            if (uiState.ambiguousQueue.isNotEmpty()) {
                val imageBaseUrl = catalogUrl.ifBlank { SessionStore.DEFAULT_TRACKER_URL }.trimEnd('/')
                CardSurface(borderColor = ScannerColors.Amber.copy(alpha = 0.55f)) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "Needs quick pick",
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ScannerColors.TextPrimary,
                                )
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = ScannerColors.AmberContainer,
                                    border = BorderStroke(1.dp, ScannerColors.Amber.copy(alpha = 0.6f)),
                                ) {
                                    Text(
                                        "${uiState.ambiguousQueue.size}",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        color = ScannerColors.FoilText,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                    )
                                }
                            }
                            if (uiState.ambiguousQueue.size > 1) {
                                TextButton(
                                    onClick = { app.syncEngine.dismissAllAmbiguous() },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) {
                                    Text("Skip all", color = ScannerColors.TextSecondary)
                                }
                            }
                        }

                        uiState.ambiguousQueue.forEachIndexed { idx, item ->
                            if (idx > 0) HorizontalDivider(color = ScannerColors.BorderSubtle)
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "Scanned ×${item.count} · ${item.layout.wireName}",
                                        style = MaterialTheme.typography.bodySmall,
                                        fontWeight = FontWeight.SemiBold,
                                        color = ScannerColors.Amber,
                                    )
                                    TextButton(
                                        onClick = { app.syncEngine.dismissAmbiguous(item) },
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                    ) {
                                        Text("Skip", style = MaterialTheme.typography.labelMedium, color = ScannerColors.TextSecondary)
                                    }
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    verticalAlignment = Alignment.Top,
                                ) {
                                    // Left: actual cropped screenshot with count pill overlay
                                    Column(
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        verticalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        val capturedBmp by produceState<ImageBitmap?>(initialValue = null, item.capturedImagePath) {
                                            val path = item.capturedImagePath ?: return@produceState
                                            value = withContext(Dispatchers.IO) {
                                                runCatching { BitmapFactory.decodeFile(path)?.asImageBitmap() }.getOrNull()
                                            }
                                        }
                                        Box(
                                            modifier = Modifier
                                                .width(92.dp)
                                                .height(128.dp)
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(ScannerColors.SurfaceElevated)
                                                .border(1.dp, ScannerColors.BorderSubtle, RoundedCornerShape(8.dp)),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            if (capturedBmp != null) {
                                                Image(
                                                    bitmap = capturedBmp!!,
                                                    contentDescription = "Scanned card",
                                                    contentScale = ContentScale.Crop,
                                                    modifier = Modifier.fillMaxSize(),
                                                )
                                            } else {
                                                Text(
                                                    "No crop",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = ScannerColors.TextSecondary,
                                                )
                                            }
                                            Surface(
                                                shape = RoundedCornerShape(6.dp),
                                                color = Color(0xCC0B1120),
                                                modifier = Modifier
                                                    .align(Alignment.BottomEnd)
                                                    .padding(4.dp),
                                            ) {
                                                Text(
                                                    "×${item.count}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.Bold,
                                                    color = Color.White,
                                                    modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                                                )
                                            }
                                        }
                                        Text(
                                            item.layout.wireName,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = ScannerColors.TextSecondary,
                                        )
                                    }

                                    // Right: clickable candidate thumbnails
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        item.candidates.forEach { match ->
                                            val refUrl = if (UrlValidator.isSafeRelativeImagePath(match.image)) "$imageBaseUrl${match.image}" else ""
                                            val refBmp by produceState<ImageBitmap?>(initialValue = null, refUrl) {
                                                if (refUrl.isBlank()) return@produceState
                                                val bytes = app.supabaseClient.fetchImageBytes(refUrl) ?: return@produceState
                                                value = withContext(Dispatchers.IO) {
                                                    runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }.getOrNull()
                                                }
                                            }
                                            val currentOwned = item.existingCounts[match.internalId] ?: 0
                                            val isMatch = currentOwned == item.count

                                            Surface(
                                                shape = RoundedCornerShape(10.dp),
                                                color = ScannerColors.SurfaceElevated,
                                                border = BorderStroke(
                                                    1.dp,
                                                    if (isMatch) ScannerColors.Emerald.copy(alpha = 0.55f) else ScannerColors.BorderSubtle,
                                                ),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(10.dp))
                                                    .clickable { scope.launch { app.syncEngine.resolveAmbiguous(item, match) } },
                                            ) {
                                                Row(
                                                    modifier = Modifier.padding(8.dp),
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                ) {
                                                    Box(
                                                        modifier = Modifier
                                                            .width(48.dp)
                                                            .height(67.dp)
                                                            .clip(RoundedCornerShape(5.dp))
                                                            .background(ScannerColors.BgDeep),
                                                    ) {
                                                        if (refBmp != null) {
                                                            Image(
                                                                bitmap = refBmp!!,
                                                                contentDescription = match.cardId,
                                                                contentScale = ContentScale.Crop,
                                                                modifier = Modifier.fillMaxSize(),
                                                            )
                                                        }
                                                    }

                                                    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                                        Row(
                                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                            verticalAlignment = Alignment.CenterVertically,
                                                        ) {
                                                            Text(
                                                                match.cardId,
                                                                style = MaterialTheme.typography.labelMedium,
                                                                fontWeight = FontWeight.Bold,
                                                                fontFamily = FontFamily.Monospace,
                                                                color = ScannerColors.TextPrimary,
                                                            )
                                                            if (match.foil) {
                                                                Text(
                                                                    "✦ Foil",
                                                                    color = ScannerColors.FoilText,
                                                                    style = MaterialTheme.typography.labelSmall,
                                                                    fontWeight = FontWeight.SemiBold,
                                                                    modifier = Modifier
                                                                        .background(ScannerColors.FoilBg, RoundedCornerShape(4.dp))
                                                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                                                )
                                                            }
                                                        }
                                                        Text(
                                                            "${match.name} · ${match.rarity}",
                                                            style = MaterialTheme.typography.bodySmall,
                                                            color = ScannerColors.TextPrimary,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis,
                                                        )
                                                        Text(
                                                            "%.0f%% · Owned: %d%s".format(
                                                                match.similarity * 100f,
                                                                currentOwned,
                                                                if (isMatch) " ✓" else "",
                                                            ),
                                                            style = MaterialTheme.typography.labelSmall,
                                                            color = if (isMatch) ScannerColors.Emerald else ScannerColors.TextSecondary,
                                                            fontWeight = if (isMatch) FontWeight.SemiBold else FontWeight.Normal,
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 5. Recent Syncs Card
            if (uiState.recentDiffs.isNotEmpty()) {
                CardSurface(borderColor = ScannerColors.BorderSubtle) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "Recent syncs (${uiState.recentDiffs.size})",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = ScannerColors.TextPrimary,
                            )
                            TextButton(
                                onClick = { scope.launch { app.syncEngine.undoLastBatch() } },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            ) {
                                Text("Undo last", color = ScannerColors.Amber)
                            }
                        }
                        uiState.recentDiffs.take(12).forEach { d ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(ScannerColors.SurfaceElevated.copy(alpha = 0.65f))
                                    .padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Surface(
                                    shape = RoundedCornerShape(5.dp),
                                    color = ScannerColors.BgDeep,
                                ) {
                                    Text(
                                        d.cardId,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        fontFamily = FontFamily.Monospace,
                                        color = ScannerColors.TextSecondary,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                    )
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        d.name,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = ScannerColors.TextPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        d.layout.wireName,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = ScannerColors.TextSecondary,
                                    )
                                }
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = ScannerColors.EmeraldContainer,
                                    border = BorderStroke(1.dp, ScannerColors.Emerald.copy(alpha = 0.45f)),
                                ) {
                                    Text(
                                        "${d.previousCount} → ${d.newCount}",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        color = ScannerColors.Emerald,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 6. Collapsible Settings & Debug Card (collapsed by default)
            val debugMb = debugBytes / (1024.0 * 1024.0)
            CardSurface(borderColor = ScannerColors.BorderSubtle) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .clickable { settingsExpanded = !settingsExpanded }
                            .padding(vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                            Text(
                                "Settings & Debug",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = ScannerColors.TextPrimary,
                            )
                            Text(
                                "${debugMode.label} · %.1f MB · ${uiState.catalogHashCount} hashes".format(debugMb),
                                style = MaterialTheme.typography.labelSmall,
                                color = ScannerColors.TextSecondary,
                            )
                        }
                        Text(
                            if (settingsExpanded) "▴" else "▾",
                            style = MaterialTheme.typography.titleMedium,
                            color = ScannerColors.TextSecondary,
                        )
                    }

                    AnimatedVisibility(visible = settingsExpanded) {
                        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                            HorizontalDivider(color = ScannerColors.BorderSubtle)

                            // Debug capture section
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    "DEBUG CAPTURE",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 0.8.sp,
                                    color = ScannerColors.TextSecondary,
                                )
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(ScannerColors.BgDeep)
                                        .padding(3.dp),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    DebugCaptureMode.entries.forEach { mode ->
                                        val selected = debugMode == mode
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(
                                                    if (selected) ScannerColors.SurfaceElevated else Color.Transparent,
                                                )
                                                .border(
                                                    width = if (selected) 1.dp else 0.dp,
                                                    color = if (selected) ScannerColors.BorderSubtle else Color.Transparent,
                                                    shape = RoundedCornerShape(8.dp),
                                                )
                                                .clickable {
                                                    debugMode = mode
                                                    app.sessionStore.debugMode = mode
                                                }
                                                .padding(vertical = 8.dp),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Text(
                                                mode.label,
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                                color = if (selected) ScannerColors.TextPrimary else ScannerColors.TextSecondary,
                                                maxLines = 1,
                                            )
                                        }
                                    }
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "Storage used: %.1f MB".format(debugMb),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = ScannerColors.TextSecondary,
                                    )
                                    TextButton(
                                        onClick = {
                                            app.debugRecorder.clearAll()
                                            debugBytes = app.debugRecorder.totalBytes()
                                        },
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                    ) {
                                        Text("Clear", color = ScannerColors.Rose)
                                    }
                                }
                                Text(
                                    "adb pull ${app.debugRecorder.pullPathHint}",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = ScannerColors.TextSecondary,
                                )
                            }

                            HorizontalDivider(color = ScannerColors.BorderSubtle)

                            // Catalog refresh section
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    "NEW EXPANSIONS",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 0.8.sp,
                                    color = ScannerColors.TextSecondary,
                                )
                                Text(
                                    "Checks automatically every 7 days. Tap when a new expansion drops.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ScannerColors.TextSecondary,
                                )
                                DarkTextField(
                                    value = catalogUrl,
                                    onValueChange = {
                                        catalogUrl = it
                                        app.sessionStore.catalogBaseUrl = it
                                    },
                                    label = "Tracker & Catalog URL",
                                )
                                OutlinedButton(
                                    enabled = catalogUrl.isNotBlank(),
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, ScannerColors.BorderSubtle),
                                    onClick = {
                                        scope.launch {
                                            app.refreshCatalogFromRemote(catalogUrl)
                                                .onSuccess { catalogMessage = "Refreshed $it hashes" }
                                                .onFailure { catalogMessage = "Error: ${it.message}" }
                                        }
                                    },
                                ) {
                                    Text("Check for New Expansions", color = ScannerColors.TextPrimary)
                                }
                                catalogMessage?.let {
                                    Text(it, style = MaterialTheme.typography.bodySmall, color = ScannerColors.TextSecondary)
                                }
                            }

                            HorizontalDivider(color = ScannerColors.BorderSubtle)

                            // Account & Supabase section
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        "ACCOUNT & SUPABASE",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        letterSpacing = 0.8.sp,
                                        color = ScannerColors.TextSecondary,
                                    )
                                    TextButton(
                                        onClick = { showConfig = !showConfig },
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                    ) {
                                        Text(if (showConfig) "Hide keys" else "Edit keys")
                                    }
                                }
                                Text(
                                    signedInEmail!!,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = ScannerColors.TextPrimary,
                                )
                                AnimatedVisibility(visible = showConfig) {
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        DarkTextField(
                                            value = supaUrl,
                                            onValueChange = { supaUrl = it; app.sessionStore.supabaseUrl = it },
                                            label = "Supabase URL",
                                        )
                                        DarkTextField(
                                            value = supaKey,
                                            onValueChange = { supaKey = it; app.sessionStore.supabaseAnonKey = it },
                                            label = "Supabase Anon Key",
                                        )
                                    }
                                }
                                OutlinedButton(
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, ScannerColors.Rose.copy(alpha = 0.55f)),
                                    onClick = {
                                        scope.launch {
                                            app.supabaseClient.logout()
                                            app.syncEngine.clearOnLogout()
                                            signedInEmail = null
                                        }
                                    },
                                ) {
                                    Text("Sign Out", color = ScannerColors.Rose)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CardSurface(
    borderColor: Color,
    content: @Composable () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = ScannerColors.SurfaceCard,
        border = BorderStroke(1.dp, borderColor),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Box(modifier = Modifier.padding(14.dp)) {
            content()
        }
    }
}

@Composable
private fun StatusChip(isLive: Boolean) {
    val bg = if (isLive) ScannerColors.EmeraldContainer else ScannerColors.SurfaceCard
    val border = if (isLive) ScannerColors.Emerald.copy(alpha = 0.65f) else ScannerColors.BorderSubtle
    val dot = if (isLive) ScannerColors.Emerald else ScannerColors.TextSecondary
    val text = if (isLive) "LIVE" else "READY"
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(dot),
            )
            Text(
                text,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.6.sp,
                color = if (isLive) ScannerColors.Emerald else ScannerColors.TextSecondary,
            )
        }
    }
}

@Composable
private fun ProfileTile(
    palette: ProfilePalette,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bg by animateColorAsState(
        targetValue = if (selected) palette.container else ScannerColors.BgDeep.copy(alpha = 0.55f),
        animationSpec = tween(220),
        label = "tileBg",
    )
    val border by animateColorAsState(
        targetValue = if (selected) palette.border else ScannerColors.BorderSubtle,
        animationSpec = tween(220),
        label = "tileBorder",
    )
    val avatarBg by animateColorAsState(
        targetValue = if (selected) palette.avatarBg else ScannerColors.SurfaceElevated,
        animationSpec = tween(200),
        label = "avatarBg",
    )

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = bg,
        border = BorderStroke(if (selected) 2.dp else 1.dp, border),
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(avatarBg),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        palette.badgeText,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.ExtraBold,
                        color = if (selected) palette.avatarText else ScannerColors.TextSecondary,
                    )
                }
                if (selected) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = palette.avatarBg.copy(alpha = 0.2f),
                        border = BorderStroke(1.dp, palette.border),
                    ) {
                        Text(
                            "ACTIVE",
                            style = MaterialTheme.typography.labelSmall,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.5.sp,
                            color = palette.bright,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    palette.title,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.ExtraBold,
                    color = if (selected) ScannerColors.TextPrimary else ScannerColors.TextSecondary,
                )
                Text(
                    palette.subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (selected) palette.bright else ScannerColors.TextSecondary.copy(alpha = 0.75f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun MetricTile(
    label: String,
    value: String,
    valueColor: Color,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(ScannerColors.SurfaceElevated.copy(alpha = 0.8f))
            .border(1.dp, ScannerColors.BorderSubtle, RoundedCornerShape(10.dp))
            .padding(vertical = 9.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            value,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = valueColor,
        )
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = ScannerColors.TextSecondary,
            maxLines = 1,
        )
    }
}

@Composable
private fun DarkTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        singleLine = true,
        shape = RoundedCornerShape(10.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = MaterialTheme.colorScheme.secondary,
            unfocusedBorderColor = ScannerColors.BorderSubtle,
            focusedContainerColor = ScannerColors.BgDeep,
            unfocusedContainerColor = ScannerColors.BgDeep,
            focusedTextColor = ScannerColors.TextPrimary,
            unfocusedTextColor = ScannerColors.TextPrimary,
            focusedLabelColor = MaterialTheme.colorScheme.secondary,
            unfocusedLabelColor = ScannerColors.TextSecondary,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun ErrorBanner(message: String, onRetry: (() -> Unit)? = null) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = ScannerColors.RoseContainer,
        border = BorderStroke(1.dp, ScannerColors.Rose.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                message,
                color = Color(0xFFFECACA),
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f),
            )
            if (onRetry != null) {
                TextButton(
                    onClick = onRetry,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                ) {
                    Text("Retry", color = Color.White, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
