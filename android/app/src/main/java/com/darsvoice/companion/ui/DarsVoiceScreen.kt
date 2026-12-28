package com.darsvoice.companion.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.ServiceUiState
import com.darsvoice.companion.model.SessionPhase
import com.darsvoice.companion.model.TargetLanguage
import com.darsvoice.companion.ui.theme.DvColors
import com.darsvoice.companion.util.YouTubeParseResult
import com.darsvoice.companion.util.YouTubeUrlParser

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DarsVoiceScreen(
    uiState: ServiceUiState,
    urlInput: String,
    personalGeminiKey: String,
    onUrlChange: (String) -> Unit,
    onPersonalKeyChange: (String) -> Unit,
    onSelectLanguage: (TargetLanguage) -> Unit,
    onSelectVoice: (MaleVoice) -> Unit,
    onSelectBackend: (String) -> Unit,
    onStartClick: () -> Unit,
    onPauseResumeClick: () -> Unit,
    onStopClick: () -> Unit,
    onVolumeChange: (Float) -> Unit,
    onToggleMute: () -> Unit,
    onToggleAutoDuck: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    var showSettings by remember { mutableStateOf(false) }
    var showDiagnostics by remember { mutableStateOf(false) }
    var showVoicePicker by remember { mutableStateOf(false) }

    val reduceMotion = remember(context) {
        val scale = runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }.getOrDefault(1f)
        scale == 0f
    }

    val parseResult = remember(urlInput) {
        if (urlInput.isBlank()) null else YouTubeUrlParser.parse(urlInput)
    }

    val isActive = uiState.phase != SessionPhase.IDLE && uiState.phase != SessionPhase.ERROR
    val statusColor = when (uiState.phase) {
        SessionPhase.LIVE -> DvColors.Emerald
        SessionPhase.CONNECTING, SessionPhase.STARTING, SessionPhase.WAITING_AUDIO, SessionPhase.RECONNECTING -> DvColors.Gold
        SessionPhase.ERROR -> DvColors.Danger
        else -> DvColors.Muted
    }

    Scaffold(
        containerColor = DvColors.Obsidian,
        bottomBar = {
            MiniPlayerBar(
                state = uiState,
                isActive = isActive,
                statusColor = statusColor,
                onPauseResume = {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onPauseResumeClick()
                },
                onToggleMute = {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onToggleMute()
                },
                onStop = {
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    onStopClick()
                },
                onOpenSettings = { showSettings = true },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Compact Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("DarsVoice", fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 24.sp, color = DvColors.Ivory)
                    Text("Android Companion · Male Voices Only", fontSize = 11.sp, color = DvColors.Gold)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = DvColors.Elevated,
                        border = BorderStroke(1.dp, statusColor),
                    ) {
                        Text(
                            text = uiState.phase.label,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = statusColor,
                        )
                    }
                    IconButton(onClick = { showDiagnostics = true }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Filled.Info, contentDescription = "Live Diagnostics", tint = DvColors.Muted)
                    }
                    IconButton(onClick = { showSettings = true }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Filled.Settings, contentDescription = "Audio & Settings", tint = DvColors.Gold)
                    }
                }
            }

            // Warning / Error Banner
            if (!uiState.errorMessage.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = DvColors.DangerBg),
                    border = BorderStroke(1.dp, DvColors.Danger),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = uiState.errorMessage,
                        color = DvColors.Danger,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            } else if (!uiState.captureSilentWarning.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = DvColors.Elevated),
                    border = BorderStroke(1.dp, DvColors.Gold),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = uiState.captureSilentWarning,
                        color = DvColors.Gold,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            }

            // Lecture Input Card
            Card(
                colors = CardDefaults.cardColors(containerColor = DvColors.Surface),
                border = BorderStroke(1.dp, DvColors.Border),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("YOUTUBE LECTURE LINK", fontSize = 11.sp, color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = urlInput,
                        onValueChange = onUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        placeholder = { Text("Paste youtube.com/watch?v=... or youtu.be/...", color = DvColors.Muted, fontSize = 13.sp) },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = DvColors.Gold,
                            unfocusedBorderColor = DvColors.Border,
                            focusedTextColor = DvColors.Ivory,
                            unfocusedTextColor = DvColors.Ivory,
                            cursorColor = DvColors.Gold,
                        ),
                    )

                    when (parseResult) {
                        is YouTubeParseResult.Video -> {
                            Text("Ready: Video ID ${parseResult.videoId}", fontSize = 12.sp, color = DvColors.Emerald)
                        }
                        is YouTubeParseResult.Channel -> {
                            Text("Official Channel (${parseResult.handle}) — tap below to pick a live lecture:", fontSize = 12.sp, color = DvColors.Gold)
                            OutlinedButton(
                                onClick = {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(parseResult.streamsUrl)))
                                },
                                border = BorderStroke(1.dp, DvColors.Gold),
                            ) {
                                Text("Open ${parseResult.handle} Live Streams", color = DvColors.Gold)
                            }
                        }
                        is YouTubeParseResult.Invalid -> {
                            Text(parseResult.message, fontSize = 12.sp, color = DvColors.Danger)
                        }
                        null -> {
                            Text("Share directly from YouTube or tap a Haramain channel below.", fontSize = 12.sp, color = DvColors.Muted)
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        YouTubeUrlParser.HARAMAIN_CHANNELS.forEach { (name, link) ->
                            OutlinedButton(
                                onClick = {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)))
                                },
                                modifier = Modifier.weight(1f),
                                border = BorderStroke(1.dp, DvColors.Border),
                            ) {
                                Text(name.replace("Al-Masjid ", ""), fontSize = 11.sp, color = DvColors.Ivory, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }

                    if (!uiState.sourceBookTitle.isNullOrBlank()) {
                        Surface(
                            color = DvColors.Elevated,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, DvColors.Emerald),
                        ) {
                            Text(
                                text = "Source Book Grounding: ${uiState.sourceBookTitle}",
                                color = DvColors.Emerald,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                    }
                }
            }

            // Language & Male Narrator Controls
            Card(
                colors = CardDefaults.cardColors(containerColor = DvColors.Surface),
                border = BorderStroke(1.dp, DvColors.Border),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("TARGET LANGUAGE & MALE NARRATOR", fontSize = 11.sp, color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        TargetLanguage.entries.forEach { lang ->
                            val selected = uiState.targetLanguage == lang
                            Button(
                                onClick = {
                                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    onSelectLanguage(lang)
                                },
                                modifier = Modifier.weight(1f).height(48.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (selected) DvColors.Gold else DvColors.Elevated,
                                    contentColor = if (selected) DvColors.GoldInk else DvColors.Ivory,
                                ),
                                border = if (selected) null else BorderStroke(1.dp, DvColors.Border),
                            ) {
                                Text(lang.shortLabel, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }

                    OutlinedButton(
                        onClick = { showVoicePicker = true },
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                        border = BorderStroke(1.dp, DvColors.Border),
                    ) {
                        Icon(Icons.Filled.GraphicEq, contentDescription = null, tint = DvColors.Gold, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Male Voice: ${uiState.selectedVoice.displayName}", color = DvColors.Ivory, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }

                    // Primary Start / Stop CTA (large touch target)
                    Button(
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            if (isActive) onStopClick() else onStartClick()
                        },
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isActive) DvColors.Danger else DvColors.Emerald,
                            contentColor = if (isActive) DvColors.GoldInk else DvColors.EmeraldInk,
                        ),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(if (isActive) Icons.Filled.Stop else Icons.Filled.PlayArrow, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = if (isActive) "Stop Translation" else "Start Translation (Capture YouTube)",
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                        )
                    }

                    if (parseResult is YouTubeParseResult.Video) {
                        OutlinedButton(
                            onClick = {
                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(parseResult.canonicalUrl)))
                            },
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            border = BorderStroke(1.dp, DvColors.Gold),
                        ) {
                            Text("Open Lecture in YouTube App", color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            // Real Audio-Reactive Waveform Card
            Card(
                colors = CardDefaults.cardColors(containerColor = DvColors.Surface),
                border = BorderStroke(1.dp, DvColors.Border),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("LIVE AUDIO MONITOR", fontSize = 11.sp, color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = if (uiState.isTranslatorSpeaking) "Speaking" else uiState.statusDetail.take(28),
                            fontSize = 11.sp,
                            color = if (uiState.isTranslatorSpeaking) DvColors.Emerald else DvColors.Muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    RealRmsWaveform(
                        inputRms = uiState.inputLastRms,
                        outputRms = uiState.outputLastRms,
                        reduceMotion = reduceMotion,
                        modifier = Modifier.fillMaxWidth().height(46.dp),
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Arabic Input RMS: ${"%.3f".format(uiState.inputLastRms)}", fontSize = 11.sp, color = DvColors.Muted)
                        Text("Translated RMS: ${"%.3f".format(uiState.outputLastRms)}", fontSize = 11.sp, color = DvColors.Emerald)
                    }
                    Text(uiState.quotaSummary, fontSize = 11.sp, color = DvColors.Muted)
                }
            }

            Text(
                text = "Educational aid only — AI-generated male narration (never cloned from scholars). Verify rulings and verses with qualified scholars. Android Chrome blocks cross-app capture; use the native YouTube app with DarsVoice foreground capture.",
                fontSize = 11.sp,
                lineHeight = 15.sp,
                color = DvColors.Muted,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp),
            )

            Spacer(Modifier.height(12.dp))
        }
    }

    if (showVoicePicker) {
        ModalBottomSheet(onDismissRequest = { showVoicePicker = false }, containerColor = DvColors.Surface) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Select Verified Male Narrator", fontFamily = FontFamily.Serif, fontSize = 20.sp, color = DvColors.Ivory)
                Text("Zero female voices exist in DarsVoice.", fontSize = 12.sp, color = DvColors.Gold)
                Spacer(Modifier.height(4.dp))
                MaleVoice.entries.forEach { v ->
                    val chosen = v == uiState.selectedVoice
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable {
                            onSelectVoice(v)
                            showVoicePicker = false
                        },
                        shape = RoundedCornerShape(10.dp),
                        color = if (chosen) DvColors.Elevated else DvColors.Obsidian,
                        border = BorderStroke(1.dp, if (chosen) DvColors.Gold else DvColors.Border),
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(v.displayName, fontWeight = FontWeight.SemiBold, color = DvColors.Ivory)
                            Text("${v.description} · ${v.licenseNote}", fontSize = 12.sp, color = DvColors.Muted)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (showSettings) {
        ModalBottomSheet(onDismissRequest = { showSettings = false }, containerColor = DvColors.Surface) {
            Column(
                modifier = Modifier.padding(16.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Audio & Backend Settings", fontFamily = FontFamily.Serif, fontSize = 20.sp, color = DvColors.Ivory)

                Text("Translated Voice Volume: ${(uiState.translatedVolume * 100).toInt()}%", fontSize = 13.sp, color = DvColors.Ivory)
                Slider(
                    value = uiState.translatedVolume,
                    onValueChange = onVolumeChange,
                    colors = SliderDefaults.colors(thumbColor = DvColors.Gold, activeTrackColor = DvColors.Emerald),
                )

                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Checkbox(
                        checked = uiState.autoDuckSource,
                        onCheckedChange = onToggleAutoDuck,
                        colors = CheckboxDefaults.colors(checkedColor = DvColors.Emerald, checkmarkColor = DvColors.EmeraldInk),
                    )
                    Text(
                        "Request AudioFocus ducking while speaking (YouTube volume lowers where OS/app permits)",
                        fontSize = 12.sp,
                        color = DvColors.Ivory,
                    )
                }

                Text(
                    "Note: Android does not expose independent per-app volume sliders to third-party apps; use YouTube/device volume for original audio when ducking is unsupported.",
                    fontSize = 11.sp,
                    color = DvColors.Muted,
                )

                HorizontalDivider(color = DvColors.Border)
                Text("Translation Backend", fontSize = 12.sp, color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    listOf(
                        "Cloud ($0)" to ServiceUiState.DEFAULT_BACKEND_URL,
                        "USB Local" to ServiceUiState.LOCAL_BACKEND_URL,
                    ).forEach { (label, url) ->
                        val active = uiState.backendBaseUrl == url
                        OutlinedButton(
                            onClick = { onSelectBackend(url) },
                            modifier = Modifier.weight(1f),
                            border = BorderStroke(1.dp, if (active) DvColors.Gold else DvColors.Border),
                        ) {
                            Text(label, color = if (active) DvColors.Gold else DvColors.Ivory, fontSize = 12.sp)
                        }
                    }
                }

                OutlinedTextField(
                    value = personalGeminiKey,
                    onValueChange = onPersonalKeyChange,
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    label = { Text("Optional Personal Gemini Key (RAM Only)") },
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = DvColors.Gold, unfocusedBorderColor = DvColors.Border, focusedTextColor = DvColors.Ivory, unfocusedTextColor = DvColors.Ivory),
                )
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (showDiagnostics) {
        ModalBottomSheet(onDismissRequest = { showDiagnostics = false }, containerColor = DvColors.Surface) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Live Capture Diagnostics", fontFamily = FontFamily.Serif, fontSize = 20.sp, color = DvColors.Ivory)
                    TextButton(onClick = { showDiagnostics = false }) { Icon(Icons.Filled.Close, contentDescription = "Close", tint = DvColors.Muted) }
                }
                Text("Input: ${uiState.inputFramesSent} frames / ${"%.1f".format(uiState.inputDurationSec)}s · Peak RMS ${"%.4f".format(uiState.inputPeakRms)}", fontSize = 12.sp, color = DvColors.Ivory)
                Text("Output: ${uiState.outputBytesReceived / 1024} KB · ${uiState.outputDecodedSamples} samples (${"%.1f".format(uiState.outputDurationSec)}s) · Peak RMS ${"%.4f".format(uiState.outputPeakRms)}", fontSize = 12.sp, color = DvColors.Emerald)
                Text("TTFA: ${uiState.firstAudioLatencyMs?.let { "${it} ms" } ?: "—"} · Renewals: ${uiState.renewalCount} · Online: ${uiState.networkOnline}", fontSize = 12.sp, color = DvColors.Muted)
                HorizontalDivider(color = DvColors.Border)
                LazyColumn(modifier = Modifier.fillMaxWidth().height(220.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(uiState.events.reversed()) { ev ->
                        Text("[${ev.timestamp}] ${ev.tag}: ${ev.detail}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = DvColors.Muted)
                    }
                }
            }
        }
    }
}

@Composable
private fun MiniPlayerBar(
    state: ServiceUiState,
    isActive: Boolean,
    statusColor: androidx.compose.ui.graphics.Color,
    onPauseResume: () -> Unit,
    onToggleMute: () -> Unit,
    onStop: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    Surface(
        color = DvColors.Surface,
        shadowElevation = 10.dp,
        border = BorderStroke(1.dp, DvColors.Border),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                Box(modifier = Modifier.size(10.dp).clip(CircleShape).background(statusColor))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(
                        text = if (isActive) state.phase.label else "DarsVoice Ready",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = DvColors.Ivory,
                        maxLines = 1,
                    )
                    Text(
                        text = "${state.targetLanguage.shortLabel} · ${state.selectedVoice.displayName}",
                        fontSize = 11.sp,
                        color = DvColors.Muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onPauseResume, enabled = isActive, modifier = Modifier.size(44.dp)) {
                    Icon(
                        if (state.phase == SessionPhase.PAUSED) Icons.Filled.PlayArrow else Icons.Filled.Pause,
                        contentDescription = if (state.phase == SessionPhase.PAUSED) "Resume" else "Pause",
                        tint = if (isActive) DvColors.Gold else DvColors.Border,
                    )
                }
                IconButton(onClick = onToggleMute, modifier = Modifier.size(44.dp)) {
                    Icon(
                        if (state.translatedMuted) Icons.Filled.VolumeOff else Icons.Filled.VolumeUp,
                        contentDescription = if (state.translatedMuted) "Unmute Voice" else "Mute Voice",
                        tint = if (state.translatedMuted) DvColors.Danger else DvColors.Ivory,
                    )
                }
                IconButton(onClick = onStop, enabled = isActive, modifier = Modifier.size(44.dp)) {
                    Icon(Icons.Filled.Stop, contentDescription = "Stop", tint = if (isActive) DvColors.Danger else DvColors.Border)
                }
                IconButton(onClick = onOpenSettings, modifier = Modifier.size(44.dp)) {
                    Icon(Icons.Filled.Settings, contentDescription = "Settings", tint = DvColors.Muted)
                }
            }
        }
    }
}

@Composable
private fun RealRmsWaveform(
    inputRms: Float,
    outputRms: Float,
    reduceMotion: Boolean,
    modifier: Modifier = Modifier,
) {
    val barCount = 24
    Canvas(modifier = modifier.clip(RoundedCornerShape(8.dp)).background(DvColors.Obsidian)) {
        val step = size.width / barCount
        val centerY = size.height / 2f
        val levelIn = (inputRms * 5.0f).coerceIn(0f, 1f)
        val levelOut = (outputRms * 5.0f).coerceIn(0f, 1f)
        for (i in 0 until barCount) {
            val isOut = i >= barCount / 2
            val energy = if (isOut) levelOut else levelIn
            val shaped = if (reduceMotion || energy < 0.02f) {
                0.08f
            } else {
                val edge = 1f - (kotlin.math.abs((i % (barCount / 2)) - (barCount / 4f)) / (barCount / 4f))
                (energy * (0.45f + 0.55f * edge)).coerceIn(0.08f, 0.92f)
            }
            val barH = size.height * shaped
            drawRoundRect(
                color = if (isOut) DvColors.Emerald else DvColors.Gold,
                topLeft = Offset(i * step + 3f, centerY - barH / 2f),
                size = Size((step - 6f).coerceAtLeast(3f), barH),
                cornerRadius = CornerRadius(3f, 3f),
            )
        }
    }
}
