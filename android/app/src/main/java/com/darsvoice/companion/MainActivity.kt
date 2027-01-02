package com.darsvoice.companion

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.SessionPhase
import com.darsvoice.companion.model.TargetLanguage
import com.darsvoice.companion.service.TranslationForegroundService
import com.darsvoice.companion.service.TranslationSessionRepository
import com.darsvoice.companion.ui.DarsVoiceScreen
import com.darsvoice.companion.ui.YouTubePlayerController
import com.darsvoice.companion.ui.theme.DarsVoiceTheme
import com.darsvoice.companion.update.AndroidAppUpdater
import com.darsvoice.companion.update.UserPreferences
import com.darsvoice.companion.util.OriginalVolumeControl
import com.darsvoice.companion.util.YouTubeParseResult
import com.darsvoice.companion.util.YouTubeUrlParser
import kotlin.math.abs

class MainActivity : ComponentActivity() {

    private val playerController = YouTubePlayerController()
    private lateinit var userPrefs: UserPreferences

    private var urlInput by mutableStateOf("")
    private var personalGeminiKey by mutableStateOf("")
    private var showConsentBanner by mutableStateOf(false)
    private var pausedByPlayer = false
    private var pausedByUser = false
    private var lastPlayerTimeSec = -1.0
    private var pendingAutoTranslate = false
    private var debugUseAccessibilityUsage = false

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        showConsentBanner = false
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            pausedByPlayer = false
            pausedByUser = false
            val st = TranslationSessionRepository.state.value
            val initialPct = OriginalVolumeControl.toPercent(st.originalVideoVolume)
            playerController.setVolume(initialPct)
            playerController.play()
            val svcIntent = Intent(this, TranslationForegroundService::class.java).apply {
                action = TranslationForegroundService.ACTION_START
                putExtra(TranslationForegroundService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(TranslationForegroundService.EXTRA_PROJECTION_DATA, result.data)
                putExtra(TranslationForegroundService.EXTRA_TARGET_LANG, st.targetLanguage.code)
                putExtra(TranslationForegroundService.EXTRA_VOICE_ID, st.selectedVoice.id)
                putExtra(TranslationForegroundService.EXTRA_BACKEND_URL, st.backendBaseUrl)
                putExtra(TranslationForegroundService.EXTRA_LECTURE_URL, urlInput.trim())
                putExtra(TranslationForegroundService.EXTRA_LECTURE_TITLE, st.lectureTitle)
                putExtra(TranslationForegroundService.EXTRA_PERSONAL_KEY, personalGeminiKey.trim())
                // Disable OS AudioFocus ducking when using our own embedded player so we do not
                // double-duck WebView down to ~3% volume on top of playerController.setVolume(22%).
                putExtra(TranslationForegroundService.EXTRA_AUTO_DUCK, st.lectureVideoId.isNullOrBlank() && st.autoDuckSource)
                if (BuildConfig.DEBUG && debugUseAccessibilityUsage) {
                    putExtra(TranslationForegroundService.EXTRA_USE_ACCESSIBILITY_USAGE, true)
                }
            }
            ContextCompat.startForegroundService(this, svcIntent)
        } else {
            TranslationSessionRepository.update {
                it.copy(
                    statusDetail = "Permission declined. Tap Translate anytime to allow audio listening.",
                    errorMessage = "Audio permission was declined. DarsVoice needs your approval to listen to the playing lecture.",
                )
            }
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val micGranted = grants[Manifest.permission.RECORD_AUDIO]
            ?: (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        if (micGranted) {
            requestSystemCaptureConsent()
        } else {
            TranslationSessionRepository.update {
                it.copy(errorMessage = "Allow audio permission so DarsVoice can listen to the lecture playing on your screen.")
            }
        }
    }

    private val unknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        AndroidAppUpdater.onUnknownSourcesResult(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        userPrefs = UserPreferences(this)
        val saved = userPrefs.load()
        TranslationSessionRepository.update {
            it.copy(
                targetLanguage = saved.targetLanguage,
                selectedVoice = saved.selectedVoice,
                originalVideoVolume = saved.originalVideoVolume,
                lastNonZeroOriginalVolume = if (saved.originalVideoVolume > 0f) saved.originalVideoVolume else it.lastNonZeroOriginalVolume,
                translatedVolume = saved.translatedVolume,
                autoDuckSource = saved.autoDuckSource,
                backendBaseUrl = saved.backendBaseUrl,
            )
        }
        AndroidAppUpdater.initialize(this)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        handleIncomingIntent(intent)

        setContent {
            DarsVoiceTheme {
                val uiState by TranslationSessionRepository.state.collectAsStateWithLifecycle()
                val updateState by AndroidAppUpdater.state.collectAsStateWithLifecycle()
                DarsVoiceScreen(
                    uiState = uiState,
                    updateState = updateState,
                    urlInput = urlInput,
                    personalGeminiKey = personalGeminiKey,
                    showConsentHint = showConsentBanner,
                    playerController = playerController,
                    onUrlChange = { urlInput = it },
                    onLoadLecture = { loadLectureFromInput() },
                    onPersonalKeyChange = { personalGeminiKey = it },
                    onSelectLanguage = { lang: TargetLanguage ->
                        userPrefs.saveTargetLanguage(lang)
                        TranslationSessionRepository.update { it.copy(targetLanguage = lang) }
                    },
                    onSelectVoice = { voice: MaleVoice ->
                        userPrefs.saveVoice(voice)
                        TranslationSessionRepository.update { it.copy(selectedVoice = voice) }
                    },
                    onSelectBackend = { url: String ->
                        userPrefs.saveBackendUrl(url)
                        TranslationSessionRepository.update { it.copy(backendBaseUrl = url) }
                    },
                    onStartClick = { ensurePermissionsAndStart() },
                    onPauseResumeClick = { togglePauseResume() },
                    onStopClick = { stopTranslationAndRestoreVolume() },
                    onOriginalVolumeChange = { vol ->
                        val safeVol = OriginalVolumeControl.normalizeFraction(vol)
                        val pct = OriginalVolumeControl.toPercent(safeVol)
                        userPrefs.saveOriginalVolume(safeVol)
                        TranslationSessionRepository.update { cur ->
                            cur.copy(
                                originalVideoVolume = safeVol,
                                lastNonZeroOriginalVolume = if (pct > 0) safeVol else cur.lastNonZeroOriginalVolume,
                            )
                        }
                        playerController.setVolume(pct)
                    },
                    onToggleOriginalMute = {
                        val cur = TranslationSessionRepository.state.value
                        val curPct = OriginalVolumeControl.toPercent(cur.originalVideoVolume)
                        val lastPct = OriginalVolumeControl.toPercent(cur.lastNonZeroOriginalVolume)
                        val (nextPct, nextLastPct) = OriginalVolumeControl.toggleMute(curPct, lastPct)
                        userPrefs.saveOriginalVolume(nextPct / 100f)
                        TranslationSessionRepository.update {
                            it.copy(
                                originalVideoVolume = nextPct / 100f,
                                lastNonZeroOriginalVolume = nextLastPct / 100f,
                            )
                        }
                        playerController.setVolume(nextPct)
                    },
                    onVolumeChange = { vol ->
                        userPrefs.saveTranslatedVolume(vol)
                        TranslationSessionRepository.update { it.copy(translatedVolume = vol) }
                        pushAudioUpdate()
                    },
                    onToggleMute = {
                        TranslationSessionRepository.update { it.copy(translatedMuted = !it.translatedMuted) }
                        pushAudioUpdate()
                    },
                    onToggleAutoDuck = { duck ->
                        userPrefs.saveAutoDuck(duck)
                        TranslationSessionRepository.update { it.copy(autoDuckSource = duck) }
                        pushAudioUpdate()
                    },
                    onCheckUpdatesManual = {
                        val active = isSessionActive(TranslationSessionRepository.state.value.phase)
                        AndroidAppUpdater.checkForUpdates(this, manual = true, isSessionActive = active)
                    },
                    onStartAppUpdate = {
                        AndroidAppUpdater.startUpdate(
                            context = this,
                            onNeedUnknownSourcesPermission = {
                                unknownSourcesLauncher.launch(AndroidAppUpdater.buildUnknownSourcesSettingsIntent(this))
                            },
                        )
                    },
                    onCancelAppUpdate = {
                        AndroidAppUpdater.cancelDownload()
                    },
                    onDeferAppUpdate = {
                        AndroidAppUpdater.deferUpdate(this)
                    },
                    onToggleAutoUpdateCheck = { enabled ->
                        AndroidAppUpdater.setAutoCheckEnabled(this, enabled)
                    },
                    onShowUpdatePrompt = {
                        AndroidAppUpdater.showPrompt()
                    },
                    onPlayerReady = {
                        val st = TranslationSessionRepository.state.value
                        val vid = st.lectureVideoId
                        if (!vid.isNullOrBlank()) {
                            playerController.loadVideo(vid, autoPlay = true)
                        }
                        if (pendingAutoTranslate && !isSessionActive(st.phase)) {
                            pendingAutoTranslate = false
                            showConsentBanner = true
                        }
                    },
                    onPlayerState = { stateCode, currentTime -> handlePlayerState(stateCode, currentTime) },
                    onVideoTitle = { title ->
                        TranslationSessionRepository.update { it.copy(lectureTitle = title) }
                    },
                    onPlayerError = { _, message ->
                        TranslationSessionRepository.update {
                            it.copy(embedErrorMessage = message, playerState = "ERROR")
                        }
                    },
                    onDismissError = {
                        TranslationSessionRepository.update { it.copy(errorMessage = null) }
                    },
                )
            }
        }
        AndroidAppUpdater.checkForUpdates(
            context = this,
            manual = false,
            isSessionActive = isSessionActive(TranslationSessionRepository.state.value.phase),
        )
    }

    override fun onResume() {
        super.onResume()
        val active = isSessionActive(TranslationSessionRepository.state.value.phase)
        if (!active) {
            AndroidAppUpdater.onSessionBecameIdle()
        }
        AndroidAppUpdater.checkForUpdates(
            context = this,
            manual = false,
            isSessionActive = active,
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        if (BuildConfig.DEBUG) {
            debugUseAccessibilityUsage = intent.getBooleanExtra("debug_use_accessibility_usage", false)
        }
        val deepLink = YouTubeUrlParser.parseDeepLink(intent.dataString)
        if (deepLink != null) {
            deepLink.targetLangCode?.let { code ->
                val lang = if (code == "bn") TargetLanguage.BENGALI else TargetLanguage.ENGLISH
                TranslationSessionRepository.update { it.copy(targetLanguage = lang) }
            }
            deepLink.voiceId?.let { vid ->
                MaleVoice.entries.firstOrNull { it.id.equals(vid, ignoreCase = true) }?.let { v ->
                    TranslationSessionRepository.update { it.copy(selectedVoice = v) }
                }
            }
            if (!deepLink.canonicalUrl.isNullOrBlank() && !deepLink.videoId.isNullOrBlank()) {
                urlInput = deepLink.canonicalUrl
                loadVideoId(deepLink.videoId, deepLink.canonicalUrl)
                if (deepLink.autoStart) {
                    pendingAutoTranslate = true
                    showConsentBanner = true
                }
            }
            return
        }

        if (intent.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty().trim()
            if (shared.isNotEmpty()) {
                urlInput = shared
                loadLectureFromInput()
            }
        }
    }

    private fun loadLectureFromInput() {
        when (val res = YouTubeUrlParser.parse(urlInput)) {
            is YouTubeParseResult.Video -> {
                urlInput = res.canonicalUrl
                loadVideoId(res.videoId, res.canonicalUrl)
            }
            is YouTubeParseResult.Channel -> {
                TranslationSessionRepository.update {
                    it.copy(
                        embedErrorMessage = null,
                        errorMessage = null,
                        statusDetail = "Select a lecture video from ${res.handle} to play here.",
                    )
                }
            }
            is YouTubeParseResult.Invalid -> {
                TranslationSessionRepository.update { it.copy(errorMessage = res.message) }
            }
        }
    }

    private fun loadVideoId(videoId: String, canonicalUrl: String) {
        lastPlayerTimeSec = -1.0
        TranslationSessionRepository.update {
            it.copy(
                lectureVideoId = videoId,
                lectureUrl = canonicalUrl,
                lectureTitle = "",
                playerState = "LOADING",
                embedErrorMessage = null,
                errorMessage = null,
                statusDetail = "Lecture loaded. Tap Translate to listen in ${it.targetLanguage.shortLabel}.",
            )
        }
        playerController.loadVideo(videoId, autoPlay = true)
    }

    private fun handlePlayerState(stateCode: Int, currentTime: Double) {
        val stateName = when (stateCode) {
            1 -> "PLAYING"
            2 -> "PAUSED"
            3 -> "BUFFERING"
            0 -> "ENDED"
            5 -> "CUED"
            else -> "UNSTARTED"
        }
        val active = isSessionActive(TranslationSessionRepository.state.value.phase)
        if (active && lastPlayerTimeSec >= 0.0 && abs(currentTime - lastPlayerTimeSec) > 2.5 && (stateCode == 1 || stateCode == 3)) {
            sendServiceAction(TranslationForegroundService.ACTION_FLUSH_AUDIO)
        }
        lastPlayerTimeSec = currentTime

        val curPhase = TranslationSessionRepository.state.value.phase
        TranslationSessionRepository.update { it.copy(playerState = stateName) }

        if (active && !pausedByUser) {
            if ((stateCode == 2 || stateCode == 0) && curPhase != SessionPhase.PAUSED) {
                pausedByPlayer = true
                sendServiceAction(TranslationForegroundService.ACTION_PAUSE)
            } else if (stateCode == 1 && pausedByPlayer && curPhase == SessionPhase.PAUSED) {
                pausedByPlayer = false
                sendServiceAction(TranslationForegroundService.ACTION_RESUME)
            }
        }
    }

    private fun togglePauseResume() {
        val paused = TranslationSessionRepository.state.value.phase == SessionPhase.PAUSED
        if (paused) {
            pausedByUser = false
            pausedByPlayer = false
            playerController.play()
            sendServiceAction(TranslationForegroundService.ACTION_RESUME)
        } else {
            pausedByUser = true
            pausedByPlayer = false
            playerController.pause()
            sendServiceAction(TranslationForegroundService.ACTION_PAUSE)
        }
    }

    private fun stopTranslationAndRestoreVolume() {
        pausedByUser = false
        pausedByPlayer = false
        showConsentBanner = false
        val st = TranslationSessionRepository.state.value
        playerController.setVolume(OriginalVolumeControl.toPercent(st.originalVideoVolume))
        sendServiceAction(TranslationForegroundService.ACTION_STOP)
        AndroidAppUpdater.onSessionBecameIdle()
    }

    private fun ensurePermissionsAndStart() {
        TranslationSessionRepository.update { it.copy(errorMessage = null, captureSilentWarning = null) }
        if (urlInput.isNotBlank() && TranslationSessionRepository.state.value.lectureVideoId == null) {
            loadLectureFromInput()
        }
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        showConsentBanner = true
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            requestSystemCaptureConsent()
        }
    }

    private fun requestSystemCaptureConsent() {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val consentIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Default to entire-screen consent on Android 14+ so users get a 1-tap approval
            // rather than needing to change the "Share one app" dropdown manually.
            mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        } else {
            mpm.createScreenCaptureIntent()
        }
        projectionLauncher.launch(consentIntent)
    }

    private fun sendServiceAction(action: String) {
        startService(Intent(this, TranslationForegroundService::class.java).setAction(action))
    }

    private fun pushAudioUpdate() {
        val st = TranslationSessionRepository.state.value
        val intent = Intent(this, TranslationForegroundService::class.java).apply {
            this.action = TranslationForegroundService.ACTION_UPDATE_AUDIO
            putExtra(TranslationForegroundService.EXTRA_VOLUME, st.translatedVolume)
            putExtra(TranslationForegroundService.EXTRA_MUTED, st.translatedMuted)
            putExtra(TranslationForegroundService.EXTRA_AUTO_DUCK, st.autoDuckSource)
        }
        startService(intent)
    }

    private fun isSessionActive(phase: SessionPhase): Boolean =
        phase != SessionPhase.IDLE && phase != SessionPhase.ERROR
}
