package com.darsvoice.companion.service

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.session.MediaSessionCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media.app.NotificationCompat.MediaStyle
import com.darsvoice.companion.MainActivity
import com.darsvoice.companion.R
import com.darsvoice.companion.audio.PlaybackCaptureEngine
import com.darsvoice.companion.audio.TranslatedAudioPlayer
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.ServiceUiState
import com.darsvoice.companion.model.SessionPhase
import com.darsvoice.companion.model.TargetLanguage
import com.darsvoice.companion.network.DarsVoiceBackendClient
import com.darsvoice.companion.network.GeminiLiveWebSocketClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

/**
 * Android 14+ compliant Foreground Service managing:
 * - Single-use MediaProjection consent + AudioPlaybackCapture (excludeUid = self).
 * - Persistent MediaSessionCompat notification (Pause / Resume / Stop).
 * - Headphone disconnect (ACTION_AUDIO_BECOMING_NOISY), incoming calls (AudioFocus loss),
 *   screen lock (partial WakeLock), and ConnectivityManager network recovery.
 */
class TranslationForegroundService : Service() {

    companion object {
        const val ACTION_START = "com.darsvoice.companion.action.START"
        const val ACTION_PAUSE = "com.darsvoice.companion.action.PAUSE"
        const val ACTION_RESUME = "com.darsvoice.companion.action.RESUME"
        const val ACTION_STOP = "com.darsvoice.companion.action.STOP"
        const val ACTION_UPDATE_AUDIO = "com.darsvoice.companion.action.UPDATE_AUDIO"

        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_PROJECTION_DATA = "extra_projection_data"
        const val EXTRA_TARGET_LANG = "extra_target_lang"
        const val EXTRA_VOICE_ID = "extra_voice_id"
        const val EXTRA_BACKEND_URL = "extra_backend_url"
        const val EXTRA_LECTURE_URL = "extra_lecture_url"
        const val EXTRA_LECTURE_TITLE = "extra_lecture_title"
        const val EXTRA_PERSONAL_KEY = "extra_personal_key"
        const val EXTRA_VOLUME = "extra_volume"
        const val EXTRA_MUTED = "extra_muted"
        const val EXTRA_AUTO_DUCK = "extra_auto_duck"

        private const val CHANNEL_ID = "darsvoice_live_channel"
        private const val NOTIFICATION_ID = 4201
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val backend = DarsVoiceBackendClient()

    private var mediaProjection: MediaProjection? = null
    private var mediaSession: MediaSessionCompat? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var captureEngine: PlaybackCaptureEngine? = null
    private var audioPlayer: TranslatedAudioPlayer? = null
    private var wsClient: GeminiLiveWebSocketClient? = null
    private var isPaused = false
    private var isRunning = false
    private var noisyReceiverRegistered = false
    private var networkCallbackRegistered = false

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            TranslationSessionRepository.log("projection_stopped", "OS stopped MediaProjection")
            stopEverything("Screen/audio capture stopped by Android system.")
        }
    }

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && isRunning && !isPaused) {
                TranslationSessionRepository.log("audio_noisy", "Headphones/Bluetooth disconnected — pausing")
                pauseTranslation("Paused: headphones/Bluetooth disconnected.")
            }
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            TranslationSessionRepository.update { it.copy(networkOnline = true) }
            if (isRunning && !isPaused) {
                wsClient?.reconnectNowIfNeeded()
            }
        }

        override fun onLost(network: Network) {
            TranslationSessionRepository.update { cur ->
                cur.copy(
                    networkOnline = false,
                    phase = if (isRunning && !isPaused) SessionPhase.RECONNECTING else cur.phase,
                    statusDetail = if (isRunning && !isPaused) "Network lost — waiting to reconnect..." else cur.statusDetail,
                )
            }
            TranslationSessionRepository.log("network_lost", "Connectivity lost")
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        mediaSession = MediaSessionCompat(this, "DarsVoiceSession").apply {
            isActive = true
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> handleStart(intent)
            ACTION_PAUSE -> pauseTranslation("Paused from notification.")
            ACTION_RESUME -> resumeTranslation()
            ACTION_STOP -> stopEverything("Stopped cleanly.")
            ACTION_UPDATE_AUDIO -> {
                val vol = intent.getFloatExtra(EXTRA_VOLUME, TranslationSessionRepository.state.value.translatedVolume)
                val muted = intent.getBooleanExtra(EXTRA_MUTED, TranslationSessionRepository.state.value.translatedMuted)
                val duck = intent.getBooleanExtra(EXTRA_AUTO_DUCK, TranslationSessionRepository.state.value.autoDuckSource)
                audioPlayer?.setVolume(vol)
                audioPlayer?.setMuted(muted)
                audioPlayer?.setAutoDuck(duck)
                TranslationSessionRepository.update {
                    it.copy(translatedVolume = vol, translatedMuted = muted, autoDuckSource = duck)
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun handleStart(intent: Intent) {
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val projectionData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA)
        }

        val lang = if (intent.getStringExtra(EXTRA_TARGET_LANG) == "bn") TargetLanguage.BENGALI else TargetLanguage.ENGLISH
        val voiceId = intent.getStringExtra(EXTRA_VOICE_ID) ?: "auto"
        val voice = MaleVoice.entries.firstOrNull { it.id == voiceId } ?: MaleVoice.AUTO
        val backendUrl = intent.getStringExtra(EXTRA_BACKEND_URL) ?: ServiceUiState.DEFAULT_BACKEND_URL
        val lectureTitle = intent.getStringExtra(EXTRA_LECTURE_URL).orEmpty()
            .ifBlank { intent.getStringExtra(EXTRA_LECTURE_TITLE).orEmpty() }
            .ifBlank { "YouTube Arabic Lecture" }
        val personalKey = intent.getStringExtra(EXTRA_PERSONAL_KEY)?.takeIf { it.isNotBlank() }

        // Mandatory Android 14+ ordering: call startForeground WITH mediaProjection|mediaPlayback BEFORE getMediaProjection!
        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification("Starting audio capture...", paused = false), fgsType)

        if (resultCode != Activity.RESULT_OK || projectionData == null) {
            stopEverything("Screen/audio capture permission was not granted.")
            return
        }

        stopInternalResourcesOnly()

        TranslationSessionRepository.update {
            it.copy(
                phase = SessionPhase.CONNECTING,
                statusDetail = "Initializing MediaProjection & audio playback...",
                targetLanguage = lang,
                selectedVoice = voice,
                backendBaseUrl = backendUrl,
                captureSilentWarning = null,
                errorMessage = null,
                inputFramesSent = 0L,
                inputDurationSec = 0.0,
                inputLastRms = 0f,
                inputPeakRms = 0f,
                outputChunksReceived = 0L,
                outputBytesReceived = 0L,
                outputDecodedSamples = 0L,
                outputDurationSec = 0.0,
                outputLastRms = 0f,
                outputPeakRms = 0f,
                firstAudioLatencyMs = null,
                reconnectCount = 0,
                renewalCount = 0,
            )
        }
        TranslationSessionRepository.log("service_start", "Android FGS started (${lang.code}, male voice=${voice.id})")

        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = try {
            mpm.getMediaProjection(resultCode, projectionData)
        } catch (e: SecurityException) {
            stopEverything("Android denied MediaProjection: ${e.message}")
            return
        }
        if (projection == null) {
            stopEverything("Could not obtain MediaProjection token.")
            return
        }

        mediaProjection = projection
        projection.registerCallback(projectionCallback, mainHandler)

        val curUi = TranslationSessionRepository.state.value
        audioPlayer = TranslatedAudioPlayer(
            context = this,
            scope = serviceScope,
            onSpeakingChange = { speaking ->
                TranslationSessionRepository.update { it.copy(isTranslatorSpeaking = speaking) }
            },
            onStats = { samples, bytes, sec, rms ->
                TranslationSessionRepository.update { cur ->
                    cur.copy(
                        outputDecodedSamples = samples,
                        outputBytesReceived = bytes,
                        outputDurationSec = sec,
                        outputLastRms = rms,
                        outputPeakRms = maxOf(cur.outputPeakRms, rms),
                    )
                }
            },
            onExternalFocusLoss = {
                if (isRunning && !isPaused) {
                    TranslationSessionRepository.log("focus_loss", "Incoming call / other media took audio focus — pausing")
                    pauseTranslation("Paused for incoming call or system audio.")
                }
            },
        ).apply {
            setVolume(curUi.translatedVolume)
            setMuted(curUi.translatedMuted)
            setAutoDuck(curUi.autoDuckSource)
            start()
        }

        wsClient = GeminiLiveWebSocketClient(
            backend = backend,
            scope = serviceScope,
            onAudioChunk = { pcm, sr, ttfaMs ->
                audioPlayer?.enqueue(pcm, sr)
                TranslationSessionRepository.update { cur ->
                    cur.copy(
                        phase = SessionPhase.LIVE,
                        outputChunksReceived = cur.outputChunksReceived + 1,
                        firstAudioLatencyMs = ttfaMs ?: cur.firstAudioLatencyMs,
                    )
                }
            },
            onInterrupted = { audioPlayer?.flush() },
            onStatus = { connected, reconnecting, detail, renewals, sourceBook, quota ->
                val phase = when {
                    isPaused -> SessionPhase.PAUSED
                    reconnecting -> SessionPhase.RECONNECTING
                    connected -> if (TranslationSessionRepository.state.value.outputChunksReceived > 0) SessionPhase.LIVE else SessionPhase.WAITING_AUDIO
                    else -> SessionPhase.CONNECTING
                }
                TranslationSessionRepository.update { cur ->
                    cur.copy(
                        phase = phase,
                        statusDetail = detail,
                        renewalCount = renewals,
                        sourceBookTitle = sourceBook ?: cur.sourceBookTitle,
                        quotaSummary = quota ?: cur.quotaSummary,
                    )
                }
                updateNotification(detail, isPaused)
            },
            onEvent = { tag, detail -> TranslationSessionRepository.log(tag, detail) },
            onFatalError = { msg -> stopEverything(msg, isError = true) },
        )

        captureEngine = PlaybackCaptureEngine(
            scope = serviceScope,
            onPcm16kFrame = { pcmBytes, rms, durSec ->
                wsClient?.sendPcm16kChunk(pcmBytes, rms)
                TranslationSessionRepository.update { cur ->
                    cur.copy(
                        inputFramesSent = cur.inputFramesSent + 1,
                        inputDurationSec = cur.inputDurationSec + durSec,
                        inputLastRms = rms,
                        inputPeakRms = maxOf(cur.inputPeakRms, rms),
                        captureSilentWarning = if (rms >= 0.008f) null else cur.captureSilentWarning,
                    )
                }
            },
            onSilenceWarning = { msg ->
                TranslationSessionRepository.log("silence_warning", msg)
                TranslationSessionRepository.update { it.copy(captureSilentWarning = msg) }
                updateNotification("Captured audio is silent — press Play in YouTube", isPaused)
            },
            onError = { msg ->
                TranslationSessionRepository.log("capture_error", msg)
                stopEverything(msg, isError = true)
            },
        )

        val started = captureEngine?.start(projection) ?: false
        if (!started) {
            stopEverything("AudioPlaybackCapture could not start on this device.", isError = true)
            return
        }

        acquireWakeLock()
        registerSystemCallbacks()
        isRunning = true
        isPaused = false
        wsClient?.start(backendUrl, lang, voice, lectureTitle, personalKey)
        updateNotification("Capturing YouTube audio (${lang.shortLabel} · ${voice.displayName})", false)
    }

    private fun pauseTranslation(reason: String) {
        if (!isRunning) return
        isPaused = true
        captureEngine?.setPaused(true)
        audioPlayer?.setPaused(true)
        releaseWakeLock()
        TranslationSessionRepository.update {
            it.copy(phase = SessionPhase.PAUSED, statusDetail = reason, isTranslatorSpeaking = false)
        }
        TranslationSessionRepository.log("paused", reason)
        updateNotification(reason, paused = true)
    }

    private fun resumeTranslation() {
        if (!isRunning) return
        isPaused = false
        acquireWakeLock()
        captureEngine?.setPaused(false)
        audioPlayer?.setPaused(false)
        wsClient?.reconnectNowIfNeeded()
        TranslationSessionRepository.update {
            it.copy(phase = SessionPhase.WAITING_AUDIO, statusDetail = "Resumed — listening for Arabic speech...")
        }
        TranslationSessionRepository.log("resumed", "Session resumed")
        updateNotification("Listening for Arabic speech...", paused = false)
    }

    private fun stopEverything(message: String, isError: Boolean = false) {
        isRunning = false
        isPaused = false
        stopInternalResourcesOnly()
        TranslationSessionRepository.update {
            it.copy(
                phase = if (isError) SessionPhase.ERROR else SessionPhase.IDLE,
                statusDetail = message,
                errorMessage = if (isError) message else null,
                isTranslatorSpeaking = false,
            )
        }
        TranslationSessionRepository.log(if (isError) "stopped_error" else "stopped", message)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun stopInternalResourcesOnly() {
        unregisterSystemCallbacks()
        releaseWakeLock()
        captureEngine?.stop(); captureEngine = null
        wsClient?.stop(releaseBackend = true); wsClient = null
        audioPlayer?.stop(); audioPlayer = null
        mediaProjection?.let { p ->
            runCatching {
                p.unregisterCallback(projectionCallback)
                p.stop()
            }
        }
        mediaProjection = null
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DarsVoice:LiveTranslation").apply {
            setReferenceCounted(false)
            acquire(3 * 60 * 60 * 1000L) // Up to 3-hour lecture
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { wl -> if (wl.isHeld) runCatching { wl.release() } }
    }

    private fun registerSystemCallbacks() {
        if (!noisyReceiverRegistered) {
            registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
            noisyReceiverRegistered = true
        }
        if (!networkCallbackRegistered) {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            runCatching {
                cm.registerDefaultNetworkCallback(networkCallback)
                networkCallbackRegistered = true
            }
        }
    }

    private fun unregisterSystemCallbacks() {
        if (noisyReceiverRegistered) {
            runCatching { unregisterReceiver(noisyReceiver) }
            noisyReceiverRegistered = false
        }
        if (networkCallbackRegistered) {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            runCatching { cm.unregisterNetworkCallback(networkCallback) }
            networkCallbackRegistered = false
        }
    }

    private fun createNotificationChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notif_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.notif_channel_desc)
            setShowBadge(false)
        }
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(text: String, paused: Boolean): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val pauseResumeAction = if (paused) {
            PendingIntent.getService(
                this, 1,
                Intent(this, TranslationForegroundService::class.java).setAction(ACTION_RESUME),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        } else {
            PendingIntent.getService(
                this, 1,
                Intent(this, TranslationForegroundService::class.java).setAction(ACTION_PAUSE),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        }
        val stopIntent = PendingIntent.getService(
            this, 2,
            Intent(this, TranslationForegroundService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_darsvoice_logo)
            .setContentTitle("DarsVoice Live Translation")
            .setContentText(text)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(
                if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause,
                if (paused) "Resume" else "Pause",
                pauseResumeAction
            )
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopIntent)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession?.sessionToken)
                    .setShowActionsInCompactView(0, 1)
            )
            .build()
    }

    private fun updateNotification(text: String, paused: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(text, paused))
    }

    override fun onDestroy() {
        stopInternalResourcesOnly()
        mediaSession?.release()
        mediaSession = null
        serviceScope.cancel()
        super.onDestroy()
    }
}
