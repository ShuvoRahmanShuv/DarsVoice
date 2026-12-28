package com.darsvoice.companion.audio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.darsvoice.companion.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Native 24 kHz mono AudioTrack player engineered for same-player isolation:
 * - Always applies AudioAttributes.ALLOW_CAPTURE_BY_NONE so our own translated
 *   speech cannot be re-captured by MediaProjection/AudioPlaybackCapture.
 * - Bounded sequential queue (prevents overlapping voices & runaway lag).
 * - Independent translated volume (0..100%) + mute + flush on seek.
 * - AudioFocus ducking (AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK) + call focus-loss pause.
 */
class TranslatedAudioPlayer(
    context: Context,
    private val scope: CoroutineScope,
    private val audioUsage: Int = AudioAttributes.USAGE_MEDIA,
    private val onSpeakingChange: (Boolean) -> Unit,
    private val onStats: (decodedSamples: Long, outputBytes: Long, outputSec: Double, lastRms: Float) -> Unit,
    private val onExternalFocusLoss: () -> Unit,
) {
    companion object {
        private const val TAG = "DarsVoicePlayer"

        fun describeUsage(usage: Int): String = when (usage) {
            AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY -> "USAGE_ASSISTANCE_ACCESSIBILITY + ALLOW_CAPTURE_BY_NONE"
            else -> "USAGE_MEDIA + ALLOW_CAPTURE_BY_NONE"
        }
    }

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var audioTrack: AudioTrack? = null
    private var currentSampleRate = PcmMath.OUTPUT_SAMPLE_RATE
    private var chunkChannel: Channel<Pair<ByteArray, Int>> = Channel(capacity = 48)
    private var writerJob: Job? = null
    private var idleSpeakingJob: Job? = null

    @Volatile private var volume: Float = 1.0f
    @Volatile private var muted: Boolean = false
    @Volatile private var autoDuckEnabled: Boolean = true
    @Volatile private var paused: Boolean = false

    private val isSpeaking = AtomicBoolean(false)
    private val hasReceivedRealAudio = AtomicBoolean(false)
    private val hasFocus = AtomicBoolean(false)

    private val totalBytes = AtomicLong(0L)
    private val totalSamples = AtomicLong(0L)
    @Volatile private var totalSeconds = 0.0

    val usageDescription: String = describeUsage(audioUsage)

    private val playbackAttributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(audioUsage)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
        .build()

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                onExternalFocusLoss()
            }
        }
    }

    private val duckFocusRequest: AudioFocusRequest = AudioFocusRequest.Builder(
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
    )
        .setAudioAttributes(playbackAttributes)
        .setAcceptsDelayedFocusGain(false)
        .setOnAudioFocusChangeListener(focusListener, mainHandler)
        .build()

    fun start() {
        stop()
        hasReceivedRealAudio.set(false)
        totalBytes.set(0L)
        totalSamples.set(0L)
        totalSeconds = 0.0
        paused = false
        chunkChannel = Channel(capacity = 48)
        ensureTrack(PcmMath.OUTPUT_SAMPLE_RATE)
        if (BuildConfig.DEBUG) {
            Log.i(TAG, "Started player ($usageDescription)")
        }

        writerJob = scope.launch(Dispatchers.IO) {
            for ((bytes, sr) in chunkChannel) {
                if (paused) continue
                writeChunkBlocking(bytes, sr)
            }
        }
    }

    fun setVolume(vol: Float) {
        volume = vol.coerceIn(0f, 1f)
        applyGain()
    }

    fun setMuted(isMuted: Boolean) {
        muted = isMuted
        applyGain()
    }

    fun setAutoDuck(enabled: Boolean) {
        autoDuckEnabled = enabled
        if (!enabled) abandonDuckFocus()
    }

    fun setPaused(isPaused: Boolean) {
        paused = isPaused
        if (isPaused) {
            flush()
            abandonDuckFocus()
        } else {
            runCatching { audioTrack?.play() }
        }
    }

    fun enqueue(bytes: ByteArray, sampleRate: Int) {
        if (paused) return
        if (!hasReceivedRealAudio.get() && PcmMath.isLeadingZeroPcmChunk(bytes)) return
        hasReceivedRealAudio.set(true)
        if (!chunkChannel.trySend(bytes to sampleRate).isSuccess) {
            chunkChannel.tryReceive()
            chunkChannel.trySend(bytes to sampleRate)
        }
    }

    /**
     * Debug-only acoustic isolation probe: plays a 1.5s 440 Hz tone exclusively through
     * this AudioTrack so emulator tests can verify ALLOW_CAPTURE_BY_NONE prevents loopback.
     */
    fun enqueueDebugIsolationTone(durationSec: Double = 1.5, freqHz: Double = 440.0) {
        if (!BuildConfig.DEBUG) return
        val sr = PcmMath.OUTPUT_SAMPLE_RATE
        val n = (sr * durationSec).toInt()
        val samples = ShortArray(n) { i ->
            (sin(2.0 * PI * freqHz * i / sr) * 14000.0).roundToInt().toShort()
        }
        val bytes = PcmMath.shortsToPcm16LeBytes(samples)
        hasReceivedRealAudio.set(true)
        chunkChannel.trySend(bytes to sr)
        Log.i(TAG, "Debug isolation tone enqueued (${durationSec}s @ ${freqHz}Hz, $usageDescription)")
    }

    fun flush() {
        while (chunkChannel.tryReceive().isSuccess) {
            // Drain stale chunks on seek or interruption
        }
        audioTrack?.let { tr ->
            runCatching {
                tr.pause()
                tr.flush()
                if (!paused) tr.play()
            }
        }
        setSpeaking(false)
    }

    fun stop() {
        writerJob?.cancel(); writerJob = null
        idleSpeakingJob?.cancel(); idleSpeakingJob = null
        chunkChannel.close()
        abandonDuckFocus()
        audioTrack?.let { tr ->
            runCatching {
                tr.pause()
                tr.flush()
                tr.stop()
                tr.release()
            }
        }
        audioTrack = null
        setSpeaking(false)
    }

    private fun ensureTrack(sampleRate: Int) {
        if (audioTrack != null && currentSampleRate == sampleRate) return
        audioTrack?.let { tr -> runCatching { tr.stop(); tr.release() } }
        currentSampleRate = sampleRate
        val minBuf = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(sampleRate / 5 * 2)

        val track = AudioTrack.Builder()
            .setAudioAttributes(playbackAttributes)
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(minBuf * 2)
            .build()

        track.setVolume(if (muted) 0f else volume)
        track.play()
        audioTrack = track
    }

    private fun writeChunkBlocking(bytes: ByteArray, sampleRate: Int) {
        ensureTrack(sampleRate)
        val tr = audioTrack ?: return
        val shorts = PcmMath.pcm16LeBytesToShorts(bytes)
        if (shorts.isEmpty()) return

        if (!isSpeaking.get()) {
            PcmMath.applyFadeIn(shorts, sampleRate)
            setSpeaking(true)
        }

        val rms = PcmMath.computeRmsShortArray(shorts)
        val written = tr.write(shorts, 0, shorts.size, AudioTrack.WRITE_BLOCKING)
        if (written > 0) {
            val outBytes = totalBytes.addAndGet((written * 2).toLong())
            val outSamples = totalSamples.addAndGet(written.toLong())
            totalSeconds += written.toDouble() / sampleRate.toDouble()
            onStats(outSamples, outBytes, totalSeconds, if (muted) 0f else rms * volume)
        }

        idleSpeakingJob?.cancel()
        idleSpeakingJob = scope.launch {
            delay(650L)
            setSpeaking(false)
        }
    }

    private fun applyGain() {
        audioTrack?.setVolume(if (muted) 0f else volume)
    }

    private fun setSpeaking(speaking: Boolean) {
        val prev = isSpeaking.getAndSet(speaking)
        if (prev != speaking) {
            onSpeakingChange(speaking)
            if (speaking && autoDuckEnabled) {
                requestDuckFocus()
            } else if (!speaking) {
                abandonDuckFocus()
            }
        }
    }

    private fun requestDuckFocus() {
        if (hasFocus.get()) return
        val res = audioManager.requestAudioFocus(duckFocusRequest)
        if (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            hasFocus.set(true)
        }
    }

    private fun abandonDuckFocus() {
        if (hasFocus.compareAndSet(true, false)) {
            audioManager.abandonAudioFocusRequest(duckFocusRequest)
        }
    }
}
