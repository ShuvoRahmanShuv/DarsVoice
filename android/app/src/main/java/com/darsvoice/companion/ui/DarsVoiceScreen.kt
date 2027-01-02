package com.darsvoice.companion.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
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
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.darsvoice.companion.R
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.ServiceUiState
import com.darsvoice.companion.model.SessionPhase
import com.darsvoice.companion.model.TargetLanguage
import com.darsvoice.companion.ui.theme.DvColors
import com.darsvoice.companion.update.UpdatePhase
import com.darsvoice.companion.update.UpdateUiState
import com.darsvoice.companion.util.OriginalVolumeControl
import com.darsvoice.companion.util.YouTubeParseResult
import com.darsvoice.companion.util.YouTubeUrlParser
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DarsVoiceScreen(
    uiState: ServiceUiState,
    updateState: UpdateUiState = UpdateUiState(),
    urlInput: String,
    personalGeminiKey: String,
    showConsentHint: Boolean,
    playerController: YouTubePlayerController,
    onUrlChange: (String) -> Unit,
    onLoadLecture: () -> Unit,
    onPersonalKeyChange: (String) -> Unit,
    onSelectLanguage: (TargetLanguage) -> Unit,
    onSelectVoice: (MaleVoice) -> Unit,
    onSelectBackend: (String) -> Unit,
    onStartClick: () -> Unit,
    onPauseResumeClick: () -> Unit,
    onStopClick: () -> Unit,
    onOriginalVolumeChange: (Float) -> Unit,
    onToggleOriginalMute: () -> Unit,
    onVolumeChange: (Float) -> Unit,
    onToggleMute: () -> Unit,
    onToggleAutoDuck: (Boolean) -> Unit,
    onCheckUpdatesManual: () -> Unit = {},
    onStartAppUpdate: () -> Unit = {},
    onCancelAppUpdate: () -> Unit = {},
    onDeferAppUpdate: () -> Unit = {},
    onToggleAutoUpdateCheck: (Boolean) -> Unit = {},
    onShowUpdatePrompt: () -> Unit = {},
    onPlayerReady: () -> Unit,
    onPlayerState: (state: Int, currentTime: Double) -> Unit,
    onVideoTitle: (title: String) -> Unit,
    onPlayerError: (code: Int, message: String) -> Unit,
    onDismissError: () -> Unit,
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
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Minimal Studio Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.ic_darsvoice_logo),
                        contentDescription = "DarsVoice logo",
                        modifier = Modifier.size(34.dp).clip(RoundedCornerShape(9.dp)),
                    )
                    Column {
                        Text(
                            "DarsVoice",
                            fontFamily = FontFamily.Serif,
                            fontWeight = FontWeight.Bold,
                            fontSize = 24.sp,
                            color = DvColors.Ivory,
                        )
                        Text(
                            "Spoken Translation · Male Voices Only",
                            fontSize = 11.sp,
                            color = DvColors.Gold,
                            letterSpacing = 0.2.sp,
                        )
                    }
                }
                Row(
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = DvColors.Elevated,
                        border = BorderStroke(1.dp, statusColor.copy(alpha = 0.65f)),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Box(modifier = Modifier.size(7.dp).clip(CircleShape).background(statusColor))
                            Text(
                                text = uiState.phase.label,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = statusColor,
                            )
                        }
                    }
                    IconButton(onClick = { showDiagnostics = true }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Filled.Info, contentDescription = "Diagnostics", tint = DvColors.Muted)
                    }
                    IconButton(onClick = { showSettings = true }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Filled.Settings, contentDescription = "Settings", tint = DvColors.Gold)
                    }
                }
            }

            // Friendly Status / Alert Banners
            if (!uiState.errorMessage.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = DvColors.DangerBg),
                    border = BorderStroke(1.dp, DvColors.Danger.copy(alpha = 0.7f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = uiState.errorMessage,
                            color = DvColors.Danger,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(onClick = onDismissError, modifier = Modifier.size(30.dp)) {
                            Icon(Icons.Filled.Close, contentDescription = "Dismiss", tint = DvColors.Danger, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            } else if (!uiState.captureSilentWarning.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = DvColors.GoldSoft),
                    border = BorderStroke(1.dp, DvColors.Gold.copy(alpha = 0.6f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = uiState.captureSilentWarning,
                        color = DvColors.Gold,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            } else if (showConsentHint) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = DvColors.EmeraldSoft),
                    border = BorderStroke(1.dp, DvColors.Emerald.copy(alpha = 0.55f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = "Android will ask once to allow listening to the lecture audio. Tap \"Start now\" or choose \"Entire screen\" to begin.",
                        color = DvColors.Ivory,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            }

            // Sleek Compact YouTube URL Input Bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = onUrlChange,
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    placeholder = {
                        Text(
                            "Paste YouTube lecture link...",
                            color = DvColors.Muted,
                            fontSize = 13.sp,
                        )
                    },
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = DvColors.Gold,
                        unfocusedBorderColor = DvColors.Border,
                        focusedContainerColor = DvColors.Surface,
                        unfocusedContainerColor = DvColors.Surface,
                        focusedTextColor = DvColors.Ivory,
                        unfocusedTextColor = DvColors.Ivory,
                        cursorColor = DvColors.Gold,
                    ),
                )
                Button(
                    onClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        onLoadLecture()
                    },
                    modifier = Modifier.height(52.dp),
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = DvColors.Gold,
                        contentColor = DvColors.GoldInk,
                    ),
                ) {
                    Text("Load", fontWeight = FontWeight.Bold)
                }
            }

            if (parseResult is YouTubeParseResult.Channel) {
                OutlinedButton(
                    onClick = {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(parseResult.streamsUrl)))
                    },
                    modifier = Modifier.fillMaxWidth(),
                    border = BorderStroke(1.dp, DvColors.Gold),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("Open ${parseResult.handle} Live Streams", color = DvColors.Gold)
                }
            }

            // 16:9 Embedded Official YouTube Player (Same Screen!)
            val activeVideoId = uiState.lectureVideoId
            if (!activeVideoId.isNullOrBlank() && uiState.embedErrorMessage == null) {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, if (uiState.phase == SessionPhase.LIVE) DvColors.Emerald.copy(alpha = 0.7f) else DvColors.Border),
                    color = DvColors.Obsidian,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    EmbeddedYouTubePlayer(
                        controller = playerController,
                        videoId = activeVideoId,
                        onPlayerReady = onPlayerReady,
                        onPlayerState = onPlayerState,
                        onVideoTitle = onVideoTitle,
                        onPlayerError = onPlayerError,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (uiState.lectureTitle.isNotBlank()) {
                    Text(
                        text = uiState.lectureTitle,
                        color = DvColors.Ivory,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            } else {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = DvColors.Surface,
                    border = BorderStroke(1.dp, if (uiState.embedErrorMessage != null) DvColors.Gold.copy(alpha = 0.6f) else DvColors.Border),
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        if (uiState.embedErrorMessage != null && !activeVideoId.isNullOrBlank()) {
                            Text(
                                text = uiState.embedErrorMessage,
                                color = DvColors.Gold,
                                fontSize = 13.sp,
                                textAlign = TextAlign.Center,
                            )
                            Spacer(Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = {
                                    context.startActivity(
                                        Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$activeVideoId"))
                                    )
                                },
                                border = BorderStroke(1.dp, DvColors.Gold),
                            ) {
                                Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, tint = DvColors.Gold, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Open in YouTube", color = DvColors.Gold)
                            }
                        } else {
                            Icon(
                                Icons.Filled.GraphicEq,
                                contentDescription = null,
                                tint = DvColors.Emerald,
                                modifier = Modifier.size(34.dp),
                            )
                            Spacer(Modifier.height(8.dp))
                            Text(
                                "Paste a lecture link above",
                                fontFamily = FontFamily.Serif,
                                fontSize = 20.sp,
                                color = DvColors.Ivory,
                            )
                            Text(
                                "The video plays right here while you hear English or বাংলা.",
                                fontSize = 12.sp,
                                color = DvColors.Muted,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(top = 4.dp),
                            )
                            Spacer(Modifier.height(12.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                YouTubeUrlParser.HARAMAIN_CHANNELS.forEach { (name, link) ->
                                    OutlinedButton(
                                        onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) },
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                        border = BorderStroke(1.dp, DvColors.Border),
                                        shape = RoundedCornerShape(999.dp),
                                    ) {
                                        Text(
                                            name.replace("Al-Masjid ", ""),
                                            fontSize = 11.sp,
                                            color = DvColors.Ivory,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (!uiState.sourceBookTitle.isNullOrBlank()) {
                Surface(
                    color = DvColors.EmeraldSoft,
                    shape = RoundedCornerShape(999.dp),
                    border = BorderStroke(1.dp, DvColors.Emerald.copy(alpha = 0.5f)),
                ) {
                    Text(
                        text = "Grounded in ${uiState.sourceBookTitle}",
                        color = DvColors.Emerald,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                    )
                }
            }

            // Primary Studio Control Surface
            Card(
                colors = CardDefaults.cardColors(containerColor = DvColors.Surface),
                border = BorderStroke(1.dp, DvColors.Border),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // Language Segmented Pills + Male Voice Chip
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        TargetLanguage.entries.forEach { lang ->
                            val selected = uiState.targetLanguage == lang
                            Button(
                                onClick = {
                                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    onSelectLanguage(lang)
                                },
                                modifier = Modifier.weight(1f).height(46.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (selected) DvColors.Gold else DvColors.Elevated,
                                    contentColor = if (selected) DvColors.GoldInk else DvColors.Ivory,
                                ),
                                border = if (selected) null else BorderStroke(1.dp, DvColors.Border),
                            ) {
                                Text(lang.shortLabel, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                            }
                        }
                    }

                    OutlinedButton(
                        onClick = { showVoicePicker = true },
                        modifier = Modifier.fillMaxWidth().height(44.dp),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, DvColors.Border),
                    ) {
                        Icon(Icons.Filled.GraphicEq, contentDescription = null, tint = DvColors.Emerald, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            "Narrator: ${uiState.selectedVoice.displayName}",
                            color = DvColors.Ivory,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }

                    // Primary Translate CTA
                    if (!isActive) {
                        Button(
                            onClick = {
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                onStartClick()
                            },
                            modifier = Modifier.fillMaxWidth().height(56.dp),
                            shape = RoundedCornerShape(14.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = DvColors.Emerald,
                                contentColor = DvColors.EmeraldInk,
                            ),
                        ) {
                            Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(22.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Translate", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        }
                        Text(
                            text = "Plays right here with original Arabic lowered gently behind the male narrator.",
                            fontSize = 11.sp,
                            color = DvColors.Muted,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    } else {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Button(
                                onClick = {
                                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    onPauseResumeClick()
                                },
                                modifier = Modifier.weight(1f).height(52.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = DvColors.Gold,
                                    contentColor = DvColors.GoldInk,
                                ),
                            ) {
                                Icon(
                                    if (uiState.phase == SessionPhase.PAUSED) Icons.Filled.PlayArrow else Icons.Filled.Pause,
                                    contentDescription = null,
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(if (uiState.phase == SessionPhase.PAUSED) "Resume" else "Pause", fontWeight = FontWeight.Bold)
                            }
                            Button(
                                onClick = {
                                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                    onStopClick()
                                },
                                modifier = Modifier.weight(1f).height(52.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = DvColors.DangerBg,
                                    contentColor = DvColors.Danger,
                                ),
                                border = BorderStroke(1.dp, DvColors.Danger.copy(alpha = 0.6f)),
                            ) {
                                Icon(Icons.Filled.Stop, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Stop", fontWeight = FontWeight.Bold)
                            }
                        }
                    }

                    // Mirrored Acoustic Waveform (Strictly Driven by Real RMS!)
                    RealRmsWaveform(
                        inputRms = uiState.inputSentRms,
                        outputRms = uiState.outputLastRms,
                        reduceMotion = reduceMotion,
                        modifier = Modifier.fillMaxWidth().height(50.dp),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = if (uiState.isTranslatorSpeaking) "Male narrator speaking" else uiState.statusDetail,
                            fontSize = 11.sp,
                            color = if (uiState.isTranslatorSpeaking) DvColors.Emerald else DvColors.Muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = uiState.firstAudioLatencyMs?.let { "${it} ms" } ?: "",
                            fontSize = 11.sp,
                            color = DvColors.Gold,
                        )
                    }

                    HorizontalDivider(color = DvColors.Border)

                    // Direct Mix Sliders
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Translated Voice", fontSize = 12.sp, color = DvColors.Ivory, fontWeight = FontWeight.Medium)
                            Text("${(uiState.translatedVolume * 100).toInt()}%", fontSize = 12.sp, color = DvColors.Emerald)
                        }
                        Slider(
                            value = uiState.translatedVolume,
                            onValueChange = onVolumeChange,
                            colors = SliderDefaults.colors(
                                thumbColor = DvColors.Emerald,
                                activeTrackColor = DvColors.Emerald,
                                inactiveTrackColor = DvColors.Elevated,
                            ),
                        )
                        val origPct = OriginalVolumeControl.toPercent(uiState.originalVideoVolume)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Original Arabic Video", fontSize = 12.sp, color = DvColors.Muted, fontWeight = FontWeight.Medium)
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("$origPct%", fontSize = 12.sp, color = DvColors.Gold)
                                TextButton(
                                    onClick = onToggleOriginalMute,
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                                ) {
                                    Text(
                                        if (origPct == 0) "Unmute" else "Mute",
                                        fontSize = 11.sp,
                                        color = if (origPct == 0) DvColors.Emerald else DvColors.Muted,
                                    )
                                }
                            }
                        }
                        Slider(
                            value = uiState.originalVideoVolume.coerceIn(0.0f, 1.0f),
                            onValueChange = onOriginalVolumeChange,
                            valueRange = 0.0f..1.0f,
                            steps = 99,
                            colors = SliderDefaults.colors(
                                thumbColor = DvColors.Gold,
                                activeTrackColor = DvColors.Gold,
                                inactiveTrackColor = DvColors.Elevated,
                            ),
                        )
                        if (isActive && origPct == 0) {
                            Text(
                                text = "Original Arabic is muted (0%). Note: Android playback capture needs at least 1–2% player volume to hear the lecture for live translation.",
                                fontSize = 10.sp,
                                lineHeight = 14.sp,
                                color = DvColors.Gold,
                            )
                        }
                    }
                }
            }

            if (!activeVideoId.isNullOrBlank()) {
                OutlinedButton(
                    onClick = {
                        context.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$activeVideoId"))
                        )
                    },
                    modifier = Modifier.fillMaxWidth().height(42.dp),
                    border = BorderStroke(1.dp, DvColors.Border),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, tint = DvColors.Muted, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Open This Video in YouTube App", color = DvColors.Muted, fontSize = 12.sp)
                }
            }

            Text(
                text = "Free educational aid · AI-generated male narration (never cloned from scholars). Verify rulings and verses with qualified scholars.",
                fontSize = 11.sp,
                lineHeight = 15.sp,
                color = DvColors.Muted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Spacer(Modifier.height(6.dp))
        }
    }

    if (showVoicePicker) {
        ModalBottomSheet(onDismissRequest = { showVoicePicker = false }, containerColor = DvColors.Surface) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Select Male Narrator", fontFamily = FontFamily.Serif, fontSize = 22.sp, color = DvColors.Ivory)
                Text("Every voice in DarsVoice is verified male.", fontSize = 12.sp, color = DvColors.Gold)
                Spacer(Modifier.height(4.dp))
                MaleVoice.entries.forEach { v ->
                    val chosen = v == uiState.selectedVoice
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable {
                            onSelectVoice(v)
                            showVoicePicker = false
                        },
                        shape = RoundedCornerShape(12.dp),
                        color = if (chosen) DvColors.Elevated else DvColors.Obsidian,
                        border = BorderStroke(1.dp, if (chosen) DvColors.Gold else DvColors.Border),
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(v.displayName, fontWeight = FontWeight.SemiBold, color = DvColors.Ivory)
                            Text(v.description, fontSize = 12.sp, color = DvColors.Muted)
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
                Text("Audio & Advanced Settings", fontFamily = FontFamily.Serif, fontSize = 22.sp, color = DvColors.Ivory)

                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Checkbox(
                        checked = uiState.autoDuckSource,
                        onCheckedChange = onToggleAutoDuck,
                        colors = CheckboxDefaults.colors(checkedColor = DvColors.Emerald, checkmarkColor = DvColors.EmeraldInk),
                    )
                    Text(
                        "Softly lower other media when the male narrator speaks",
                        fontSize = 13.sp,
                        color = DvColors.Ivory,
                    )
                }

                HorizontalDivider(color = DvColors.Border)
                Text("Translation Server", fontSize = 12.sp, color = DvColors.Gold, fontWeight = FontWeight.SemiBold)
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
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = DvColors.Gold,
                        unfocusedBorderColor = DvColors.Border,
                        focusedTextColor = DvColors.Ivory,
                        unfocusedTextColor = DvColors.Ivory,
                    ),
                )
                Text(uiState.quotaSummary, fontSize = 11.sp, color = DvColors.Muted)

                HorizontalDivider(color = DvColors.Border)
                AboutAndUpdatesCard(
                    updateState = updateState,
                    onCheckUpdatesManual = onCheckUpdatesManual,
                    onStartAppUpdate = onStartAppUpdate,
                    onCancelAppUpdate = onCancelAppUpdate,
                    onToggleAutoUpdateCheck = onToggleAutoUpdateCheck,
                    onShowUpdatePrompt = onShowUpdatePrompt,
                )

                HorizontalDivider(color = DvColors.Border)
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = DvColors.Elevated,
                    border = BorderStroke(1.dp, DvColors.Gold.copy(alpha = 0.55f)),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            "Support DarsVoice (Voluntary)",
                            fontFamily = FontFamily.Serif,
                            fontSize = 18.sp,
                            color = DvColors.Gold,
                        )
                        Text(
                            "Free forever with zero ads or subscriptions. If this app helps you, you may send voluntary Sadaqah Jariyah via bKash Send Money (Personal).",
                            fontSize = 12.sp,
                            color = DvColors.Ivory,
                            lineHeight = 16.sp,
                        )
                        Text(
                            "01643844182",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            color = DvColors.Gold,
                        )
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Button(
                                onClick = {
                                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                    cm.setPrimaryClip(ClipData.newPlainText("DarsVoice bKash", "01643844182"))
                                    Toast.makeText(context, "Copied 01643844182", Toast.LENGTH_SHORT).show()
                                },
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = DvColors.Gold,
                                    contentColor = DvColors.GoldInk,
                                ),
                            ) {
                                Text("Copy Number", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            }
                            OutlinedButton(
                                onClick = {
                                    context.startActivity(
                                        Intent(Intent.ACTION_VIEW, Uri.parse("https://www.bkash.com/index.php/en/products-services/send-money"))
                                    )
                                },
                                modifier = Modifier.weight(1f),
                                border = BorderStroke(1.dp, DvColors.Border),
                            ) {
                                Text("bKash Guide", color = DvColors.Ivory, fontSize = 12.sp)
                            }
                        }
                        Text(
                            "Use Send Money inside your bKash app only. Never share your PIN or OTP.",
                            fontSize = 11.sp,
                            color = DvColors.Muted,
                        )
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (showDiagnostics) {
        ModalBottomSheet(onDismissRequest = { showDiagnostics = false }, containerColor = DvColors.Surface) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Live Audio Diagnostics", fontFamily = FontFamily.Serif, fontSize = 20.sp, color = DvColors.Ivory)
                    TextButton(onClick = { showDiagnostics = false }) {
                        Icon(Icons.Filled.Close, contentDescription = "Close", tint = DvColors.Muted)
                    }
                }
                Text("Isolation: ${uiState.audioUsageMode}", fontSize = 11.sp, color = DvColors.Gold)
                Text("Player: ${uiState.playerState} · Online: ${uiState.networkOnline}", fontSize = 11.sp, color = DvColors.Muted)
                Text("Input: ${uiState.inputFramesSent} frames / ${"%.1f".format(uiState.inputDurationSec)}s · rawRMS ${"%.4f".format(uiState.inputRawRms)} · sentRMS ${"%.4f".format(uiState.inputSentRms)} · peak ${"%.4f".format(uiState.inputPeakRms)}", fontSize = 11.sp, color = DvColors.Ivory)
                Text("Feedback peak while paused & speaking: ${"%.4f".format(uiState.feedbackPeakWhilePaused)}", fontSize = 11.sp, color = if (uiState.feedbackPeakWhilePaused < 0.005f) DvColors.Emerald else DvColors.Danger)
                Text("Output: ${uiState.outputBytesReceived / 1024} KB · ${uiState.outputDecodedSamples} samples (${"%.1f".format(uiState.outputDurationSec)}s) · peakRMS ${"%.4f".format(uiState.outputPeakRms)}", fontSize = 11.sp, color = DvColors.Emerald)
                Text("TTFA: ${uiState.firstAudioLatencyMs?.let { "${it} ms" } ?: "—"} · Renewals: ${uiState.renewalCount}", fontSize = 11.sp, color = DvColors.Muted)
                HorizontalDivider(color = DvColors.Border)
                LazyColumn(modifier = Modifier.fillMaxWidth().height(210.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(uiState.events.reversed()) { ev ->
                        Text("[${ev.timestamp}] ${ev.tag}: ${ev.detail}", fontSize = 10.sp, fontFamily = FontFamily.Monospace, color = DvColors.Muted)
                    }
                }
            }
        }
    }

    if (updateState.promptVisible) {
        AppUpdateDialog(
            updateState = updateState,
            onUpdateNow = onStartAppUpdate,
            onCancel = onCancelAppUpdate,
            onLater = onDeferAppUpdate,
        )
    }
}

private fun formatCheckedTime(ms: Long): String {
    if (ms <= 0L) return "Not checked yet"
    return SimpleDateFormat("MMM d, HH:mm", Locale.US).format(Date(ms))
}

private fun formatBytesMb(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    return "%.1f MB".format(bytes / (1024.0 * 1024.0))
}

@Composable
private fun AboutAndUpdatesCard(
    updateState: UpdateUiState,
    onCheckUpdatesManual: () -> Unit,
    onStartAppUpdate: () -> Unit,
    onCancelAppUpdate: () -> Unit,
    onToggleAutoUpdateCheck: (Boolean) -> Unit,
    onShowUpdatePrompt: () -> Unit,
) {
    val isBusy = updateState.phase == UpdatePhase.CHECKING ||
        updateState.phase == UpdatePhase.DOWNLOADING ||
        updateState.phase == UpdatePhase.VERIFYING ||
        updateState.phase == UpdatePhase.INSTALLING
    val hasNewer = (updateState.latestVersionCode ?: 0) > updateState.installedVersionCode

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = DvColors.Elevated,
        border = BorderStroke(1.dp, if (hasNewer) DvColors.Emerald.copy(alpha = 0.65f) else DvColors.Border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("About DarsVoice", fontFamily = FontFamily.Serif, fontSize = 18.sp, color = DvColors.Ivory)
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = when {
                        hasNewer -> DvColors.EmeraldSoft
                        updateState.phase == UpdatePhase.FAILED -> DvColors.DangerBg
                        else -> DvColors.Obsidian
                    },
                ) {
                    Text(
                        text = updateState.phase.label,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = when {
                            hasNewer -> DvColors.Emerald
                            updateState.phase == UpdatePhase.FAILED -> DvColors.Danger
                            else -> DvColors.Gold
                        },
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
            }

            Text(
                text = "Installed: v${updateState.installedVersionName} (${updateState.installedVersionCode})",
                fontSize = 12.sp,
                color = DvColors.Ivory,
            )
            if (!updateState.latestVersionName.isNullOrBlank()) {
                Text(
                    text = "Latest: v${updateState.latestVersionName} (${updateState.latestVersionCode ?: "—"})",
                    fontSize = 12.sp,
                    color = if (hasNewer) DvColors.Emerald else DvColors.Muted,
                )
            }
            Text(
                text = "Last checked: ${formatCheckedTime(updateState.lastCheckedAtMs)}",
                fontSize = 11.sp,
                color = DvColors.Muted,
            )

            if (updateState.phase == UpdatePhase.DOWNLOADING || updateState.phase == UpdatePhase.VERIFYING || updateState.phase == UpdatePhase.INSTALLING) {
                val frac = (updateState.progressPercent / 100f).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { frac },
                    modifier = Modifier.fillMaxWidth(),
                    color = DvColors.Emerald,
                    trackColor = DvColors.Obsidian,
                )
                Text(
                    text = "${updateState.phase.label} · ${updateState.progressPercent}% (${formatBytesMb(updateState.downloadedBytes)} / ${formatBytesMb(updateState.totalBytes)})",
                    fontSize = 11.sp,
                    color = DvColors.Emerald,
                )
            }

            if (hasNewer && updateState.releaseNotes.isNotBlank()) {
                Text(
                    text = updateState.releaseNotes,
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                    color = DvColors.Muted,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (!updateState.errorMessage.isNullOrBlank()) {
                Text(
                    text = updateState.errorMessage,
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                    color = if (updateState.phase == UpdatePhase.FAILED) DvColors.Danger else DvColors.Gold,
                )
            }

            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Checkbox(
                    checked = updateState.autoCheckEnabled,
                    onCheckedChange = onToggleAutoUpdateCheck,
                    colors = CheckboxDefaults.colors(checkedColor = DvColors.Emerald, checkmarkColor = DvColors.EmeraldInk),
                )
                Text("Check for updates automatically", fontSize = 12.sp, color = DvColors.Ivory)
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                if (updateState.phase == UpdatePhase.DOWNLOADING) {
                    OutlinedButton(
                        onClick = onCancelAppUpdate,
                        modifier = Modifier.weight(1f),
                        border = BorderStroke(1.dp, DvColors.Danger),
                    ) {
                        Text("Cancel", color = DvColors.Danger, fontSize = 12.sp)
                    }
                } else {
                    OutlinedButton(
                        onClick = onCheckUpdatesManual,
                        enabled = !isBusy,
                        modifier = Modifier.weight(1f),
                        border = BorderStroke(1.dp, DvColors.Border),
                    ) {
                        Text(if (updateState.phase == UpdatePhase.CHECKING) "Checking..." else "Check for Updates", color = DvColors.Ivory, fontSize = 12.sp)
                    }
                    if (hasNewer) {
                        Button(
                            onClick = { if (updateState.promptVisible) onStartAppUpdate() else onShowUpdatePrompt() },
                            enabled = !isBusy,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = DvColors.Emerald, contentColor = DvColors.EmeraldInk),
                        ) {
                            Text(if (updateState.phase == UpdatePhase.FAILED) "Retry" else "Update Now", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AppUpdateDialog(
    updateState: UpdateUiState,
    onUpdateNow: () -> Unit,
    onCancel: () -> Unit,
    onLater: () -> Unit,
) {
    val isDownloading = updateState.phase == UpdatePhase.DOWNLOADING
    val isBusy = isDownloading || updateState.phase == UpdatePhase.VERIFYING || updateState.phase == UpdatePhase.INSTALLING

    AlertDialog(
        onDismissRequest = {
            if (!updateState.mandatory && !isBusy) onLater()
        },
        containerColor = DvColors.Surface,
        title = {
            Column {
                Text(
                    text = if (updateState.mandatory) "Required DarsVoice Update" else "New DarsVoice Update Available",
                    fontFamily = FontFamily.Serif,
                    fontSize = 20.sp,
                    color = DvColors.Ivory,
                )
                Text(
                    text = "Version ${updateState.latestVersionName ?: ""}",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DvColors.Emerald,
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = updateState.releaseNotes.ifBlank { "Enjoy the latest improvements and bug fixes." },
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = DvColors.Ivory,
                )
                if (updateState.apkSizeBytes > 0L) {
                    Text(
                        text = "Download size: ${formatBytesMb(updateState.apkSizeBytes)}",
                        fontSize = 11.sp,
                        color = DvColors.Muted,
                    )
                }
                if (isBusy) {
                    LinearProgressIndicator(
                        progress = { (updateState.progressPercent / 100f).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth(),
                        color = DvColors.Emerald,
                        trackColor = DvColors.Obsidian,
                    )
                    Text(
                        text = "${updateState.phase.label} · ${updateState.progressPercent}% (${formatBytesMb(updateState.downloadedBytes)} / ${formatBytesMb(updateState.totalBytes)})",
                        fontSize = 11.sp,
                        color = DvColors.Emerald,
                    )
                }
                if (!updateState.errorMessage.isNullOrBlank()) {
                    Text(
                        text = updateState.errorMessage,
                        fontSize = 11.sp,
                        lineHeight = 15.sp,
                        color = if (updateState.phase == UpdatePhase.FAILED) DvColors.Danger else DvColors.Gold,
                    )
                }
            }
        },
        confirmButton = {
            if (!isBusy) {
                Button(
                    onClick = onUpdateNow,
                    colors = ButtonDefaults.buttonColors(containerColor = DvColors.Emerald, contentColor = DvColors.EmeraldInk),
                ) {
                    Text(if (updateState.phase == UpdatePhase.FAILED) "Retry" else "Update Now", fontWeight = FontWeight.Bold)
                }
            }
        },
        dismissButton = {
            if (isDownloading) {
                TextButton(onClick = onCancel) {
                    Text("Cancel", color = DvColors.Danger)
                }
            } else if (!updateState.mandatory && !isBusy) {
                TextButton(onClick = onLater) {
                    Text("Later", color = DvColors.Muted)
                }
            }
        },
    )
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
        shadowElevation = 12.dp,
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
                Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(statusColor))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(
                        text = if (isActive) state.phase.label else "Ready",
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
                        if (state.translatedMuted) Icons.AutoMirrored.Filled.VolumeOff else Icons.AutoMirrored.Filled.VolumeUp,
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
    val barCount = 30
    Canvas(modifier = modifier.clip(RoundedCornerShape(10.dp)).background(DvColors.Obsidian)) {
        val step = size.width / barCount
        val centerY = size.height / 2f
        val levelIn = (inputRms * 5.2f).coerceIn(0f, 1f)
        val levelOut = (outputRms * 5.2f).coerceIn(0f, 1f)
        for (i in 0 until barCount) {
            val isOut = i >= barCount / 2
            val energy = if (isOut) levelOut else levelIn
            val shaped = if (reduceMotion || energy < 0.02f) {
                0.08f
            } else {
                val edge = 1f - (kotlin.math.abs((i % (barCount / 2)) - (barCount / 4f)) / (barCount / 4f))
                (energy * (0.38f + 0.62f * edge)).coerceIn(0.08f, 0.90f)
            }
            val barH = size.height * shaped
            drawRoundRect(
                color = if (isOut) DvColors.Emerald else DvColors.Gold,
                topLeft = Offset(i * step + 2.5f, centerY - barH / 2f),
                size = Size((step - 5f).coerceAtLeast(2.5f), barH),
                cornerRadius = CornerRadius(3f, 3f),
            )
        }
    }
}
