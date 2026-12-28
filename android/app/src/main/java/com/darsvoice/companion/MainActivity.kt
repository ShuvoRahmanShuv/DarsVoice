package com.darsvoice.companion

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.TargetLanguage
import com.darsvoice.companion.service.TranslationForegroundService
import com.darsvoice.companion.service.TranslationSessionRepository
import com.darsvoice.companion.ui.DarsVoiceScreen
import com.darsvoice.companion.ui.theme.DarsVoiceTheme

class MainActivity : ComponentActivity() {

    private var urlInput by mutableStateOf("")
    private var personalGeminiKey by mutableStateOf("")

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val st = TranslationSessionRepository.state.value
            val svcIntent = Intent(this, TranslationForegroundService::class.java).apply {
                action = TranslationForegroundService.ACTION_START
                putExtra(TranslationForegroundService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(TranslationForegroundService.EXTRA_PROJECTION_DATA, result.data)
                putExtra(TranslationForegroundService.EXTRA_TARGET_LANG, st.targetLanguage.code)
                putExtra(TranslationForegroundService.EXTRA_VOICE_ID, st.selectedVoice.id)
                putExtra(TranslationForegroundService.EXTRA_BACKEND_URL, st.backendBaseUrl)
                putExtra(TranslationForegroundService.EXTRA_LECTURE_URL, urlInput.trim())
                putExtra(TranslationForegroundService.EXTRA_PERSONAL_KEY, personalGeminiKey.trim())
            }
            ContextCompat.startForegroundService(this, svcIntent)
        } else {
            TranslationSessionRepository.update {
                it.copy(statusDetail = "Android screen/audio capture permission was cancelled.")
            }
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val micGranted = grants[Manifest.permission.RECORD_AUDIO]
            ?: (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        if (micGranted) {
            requestMediaProjection()
        } else {
            TranslationSessionRepository.update {
                it.copy(errorMessage = "Audio permission is required by Android to initialize AudioPlaybackCapture.")
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleIncomingShare(intent)

        setContent {
            DarsVoiceTheme {
                val uiState by TranslationSessionRepository.state.collectAsStateWithLifecycle()
                DarsVoiceScreen(
                    uiState = uiState,
                    urlInput = urlInput,
                    personalGeminiKey = personalGeminiKey,
                    onUrlChange = { urlInput = it },
                    onPersonalKeyChange = { personalGeminiKey = it },
                    onSelectLanguage = { lang: TargetLanguage ->
                        TranslationSessionRepository.update { it.copy(targetLanguage = lang) }
                    },
                    onSelectVoice = { voice: MaleVoice ->
                        TranslationSessionRepository.update { it.copy(selectedVoice = voice) }
                    },
                    onSelectBackend = { url: String ->
                        TranslationSessionRepository.update { it.copy(backendBaseUrl = url) }
                    },
                    onStartClick = { ensurePermissionsAndStart() },
                    onPauseResumeClick = {
                        val paused = TranslationSessionRepository.state.value.phase == com.darsvoice.companion.model.SessionPhase.PAUSED
                        sendServiceAction(
                            if (paused) TranslationForegroundService.ACTION_RESUME else TranslationForegroundService.ACTION_PAUSE
                        )
                    },
                    onStopClick = { sendServiceAction(TranslationForegroundService.ACTION_STOP) },
                    onVolumeChange = { vol ->
                        TranslationSessionRepository.update { it.copy(translatedVolume = vol) }
                        pushAudioUpdate()
                    },
                    onToggleMute = {
                        TranslationSessionRepository.update { it.copy(translatedMuted = !it.translatedMuted) }
                        pushAudioUpdate()
                    },
                    onToggleAutoDuck = { duck ->
                        TranslationSessionRepository.update { it.copy(autoDuckSource = duck) }
                        pushAudioUpdate()
                    },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingShare(intent)
    }

    private fun handleIncomingShare(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty().trim()
            if (shared.isNotEmpty()) {
                urlInput = shared
            }
        }
    }

    private fun ensurePermissionsAndStart() {
        TranslationSessionRepository.update { it.copy(errorMessage = null, captureSilentWarning = null) }
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            requestMediaProjection()
        }
    }

    private fun requestMediaProjection() {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(mpm.createScreenCaptureIntent())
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
}
