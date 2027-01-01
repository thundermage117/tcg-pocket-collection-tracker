package com.tcgpocket.scanner

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.tcgpocket.scanner.capture.ScannerOverlayService
import com.tcgpocket.scanner.data.DebugCaptureMode
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as ScannerApp
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    ScannerControlScreen(app)
                }
            }
        }
    }
}

@Composable
private fun ScannerControlScreen(app: ScannerApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val uiState by app.syncEngine.state.collectAsState()

    var signedInEmail by remember { mutableStateOf(app.sessionStore.getAuthSession()?.email) }
    var emailInput by remember { mutableStateOf(signedInEmail.orEmpty()) }
    var otpInput by remember { mutableStateOf("") }
    var otpSent by remember { mutableStateOf(false) }
    var authBusy by remember { mutableStateOf(false) }
    var authError by remember { mutableStateOf<String?>(null) }

    var showConfig by remember { mutableStateOf(app.sessionStore.supabaseUrl.isBlank()) }
    var supaUrl by remember { mutableStateOf(app.sessionStore.supabaseUrl) }
    var supaKey by remember { mutableStateOf(app.sessionStore.supabaseAnonKey) }
    var catalogUrl by remember { mutableStateOf(app.sessionStore.catalogBaseUrl) }

    var isAlt by remember { mutableStateOf(app.sessionStore.isAltProfile) }
    var selectedExp by remember { mutableStateOf(app.sessionStore.expansionFilter) }
    var expansions by remember { mutableStateOf<List<String>>(emptyList()) }
    var expMenuOpen by remember { mutableStateOf(false) }

    var debugMode by remember { mutableStateOf(app.sessionStore.debugMode) }
    var debugBytes by remember { mutableLongStateOf(app.debugRecorder.totalBytes()) }
    var catalogMessage by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        val cat = app.getCatalog()
        expansions = cat.expansions.sorted()
        if (signedInEmail != null) {
            app.syncEngine.refreshCollection(force = false)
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
        mediaProjectionLauncher.launch(mpm.createScreenCaptureIntent())
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("TCG Pocket Scanner", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)

        // 1. Account Card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(if (signedInEmail != null) "Signed in" else "Sign in", style = MaterialTheme.typography.titleMedium)
                    TextButton(onClick = { showConfig = !showConfig }) { Text(if (showConfig) "Hide config" else "Supabase config") }
                }

                if (showConfig) {
                    OutlinedTextField(
                        value = supaUrl,
                        onValueChange = { supaUrl = it; app.sessionStore.supabaseUrl = it },
                        label = { Text("Supabase URL") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = supaKey,
                        onValueChange = { supaKey = it; app.sessionStore.supabaseAnonKey = it },
                        label = { Text("Supabase Anon Key") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                if (signedInEmail == null) {
                    OutlinedTextField(
                        value = emailInput,
                        onValueChange = { emailInput = it },
                        label = { Text("Email") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (otpSent) {
                        OutlinedTextField(
                            value = otpInput,
                            onValueChange = { otpInput = it.filter(Char::isDigit).take(8) },
                            label = { Text("6-digit OTP code") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            enabled = !authBusy && emailInput.isNotBlank(),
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
                        ) { Text(if (otpSent) "Resend Code" else "Send Code") }
                        if (otpSent) {
                            Button(
                                enabled = !authBusy && otpInput.length >= 6,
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
                            ) { Text("Verify") }
                        }
                    }
                } else {
                    Text(signedInEmail!!, style = MaterialTheme.typography.bodyMedium)
                    OutlinedButton(onClick = {
                        scope.launch {
                            app.supabaseClient.logout()
                            signedInEmail = null
                        }
                    }) { Text("Sign Out") }
                }

                authError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        }

        // 2. Scanner Controls Card
        if (signedInEmail != null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Floating Scanner", style = MaterialTheme.typography.titleMedium)

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (!isAlt) {
                            Button(onClick = {}) { Text("Main") }
                            OutlinedButton(onClick = {
                                isAlt = true
                                app.sessionStore.isAltProfile = true
                                scope.launch { app.syncEngine.refreshCollection(force = true) }
                            }) { Text("Alt") }
                        } else {
                            OutlinedButton(onClick = {
                                isAlt = false
                                app.sessionStore.isAltProfile = false
                                scope.launch { app.syncEngine.refreshCollection(force = true) }
                            }) { Text("Main") }
                            Button(onClick = {}) { Text("Alt") }
                        }
                        Spacer(modifier = Modifier.weight(1f))
                        Text("${uiState.collectionCount} tracked", style = MaterialTheme.typography.bodySmall)
                    }

                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Set filter:", style = MaterialTheme.typography.bodyMedium)
                        Box {
                            OutlinedButton(onClick = { expMenuOpen = true }) {
                                Text(selectedExp ?: "All sets")
                            }
                            DropdownMenu(expanded = expMenuOpen, onDismissRequest = { expMenuOpen = false }) {
                                DropdownMenuItem(
                                    text = { Text("All sets") },
                                    onClick = {
                                        selectedExp = null
                                        app.sessionStore.expansionFilter = null
                                        expMenuOpen = false
                                    },
                                )
                                expansions.forEach { exp ->
                                    DropdownMenuItem(
                                        text = { Text(exp) },
                                        onClick = {
                                            selectedExp = exp
                                            app.sessionStore.expansionFilter = exp
                                            expMenuOpen = false
                                        },
                                    )
                                }
                            }
                        }
                        TextButton(onClick = { scope.launch { app.syncEngine.refreshCollection(force = true) } }) {
                            Text("Sync DB")
                        }
                    }

                    if (!uiState.isOverlayRunning) {
                        Button(
                            onClick = { startOverlayFlow() },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Start Floating Scanner") }
                    } else {
                        Button(
                            onClick = {
                                context.startService(
                                    Intent(context, ScannerOverlayService::class.java)
                                        .setAction(ScannerOverlayService.ACTION_STOP),
                                )
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Stop Scanner") }
                    }

                    Text(
                        "Frames: ${uiState.framesScanned} · Cards seen: ${uiState.cardsObserved} · Auto-synced: ${uiState.recentDiffs.size}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    uiState.lastError?.let {
                        Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }

        // 3. Ambiguous Queue (only when non-empty)
        if (uiState.ambiguousQueue.isNotEmpty()) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Needs quick pick (${uiState.ambiguousQueue.size})", style = MaterialTheme.typography.titleMedium)
                    uiState.ambiguousQueue.forEach { item ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("${item.layout.wireName} · count x${item.count} (OCR: ${item.rawOcr})", style = MaterialTheme.typography.bodySmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                item.candidates.forEach { match ->
                                    OutlinedButton(onClick = {
                                        scope.launch { app.syncEngine.resolveAmbiguous(item, match) }
                                    }) {
                                        Text("${match.cardId} ${match.name.take(10)}")
                                    }
                                }
                                TextButton(onClick = { app.syncEngine.dismissAmbiguous(item) }) { Text("Skip") }
                            }
                        }
                    }
                }
            }
        }

        // 4. Recent Auto-Synced Log
        if (uiState.recentDiffs.isNotEmpty()) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Recent syncs", style = MaterialTheme.typography.titleMedium)
                        TextButton(onClick = { scope.launch { app.syncEngine.undoLastBatch() } }) { Text("Undo last") }
                    }
                    uiState.recentDiffs.take(12).forEach { d ->
                        Text(
                            "${d.cardId} ${d.name}: ${d.previousCount} → ${d.newCount} (${d.layout.wireName})",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
        }

        // 5. Catalog & Debug Capture Card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Catalog & Debug", style = MaterialTheme.typography.titleMedium)
                Text("Loaded hashes: ${uiState.catalogHashCount}", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(
                    value = catalogUrl,
                    onValueChange = { catalogUrl = it },
                    label = { Text("Vercel URL (optional remote hash refresh)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedButton(
                    enabled = catalogUrl.isNotBlank(),
                    onClick = {
                        scope.launch {
                            app.refreshCatalogFromRemote(catalogUrl)
                                .onSuccess { catalogMessage = "Refreshed $it hashes" }
                                .onFailure { catalogMessage = "Error: ${it.message}" }
                        }
                    },
                ) { Text("Refresh Catalog") }
                catalogMessage?.let { Text(it, style = MaterialTheme.typography.bodySmall) }

                Spacer(modifier = Modifier.height(4.dp))
                Text("Debug capture (temporary local logs + images)", style = MaterialTheme.typography.bodyMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DebugCaptureMode.entries.forEach { mode ->
                        if (debugMode == mode) {
                            Button(onClick = {}) { Text(mode.label, style = MaterialTheme.typography.bodySmall) }
                        } else {
                            OutlinedButton(onClick = {
                                debugMode = mode
                                app.sessionStore.debugMode = mode
                            }) { Text(mode.label, style = MaterialTheme.typography.bodySmall) }
                        }
                    }
                }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    val mb = debugBytes / (1024.0 * 1024.0)
                    Text("Used: %.1f MB".format(mb), style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = {
                        app.debugRecorder.clearAll()
                        debugBytes = app.debugRecorder.totalBytes()
                    }) { Text("Clear debug data") }
                }
                Text(
                    "adb pull ${app.debugRecorder.pullPathHint}",
                    style = MaterialTheme.typography.labelSmall,
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
    }
}
