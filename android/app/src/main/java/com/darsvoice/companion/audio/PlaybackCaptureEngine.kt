package com.darsvoice.companion.audio

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Process
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Captures permitted internal playback audio (e.g., official YouTube Android app)
 * using Android 10+ AudioPlaybackCaptureConfiguration while EXCLUDING DarsVoice's
 * own UID so translated narration can NEVER feed back into the capture stream.
 */
class PlaybackCaptureEngine(
    private val scope: CoroutineScope,
    private val onPcm16kFrame: (pcmBytes: ByteArray, rms: Float, durationSec: Double) -> Unit,
    private val onSilenceWarning: (message: String) -> Unit,
    private val onError: (message: String) -> Unit,
) {
    private var audioRecord: AudioRecord? = null
    private var captureJob: Job? = null
    @Volatile private var paused = false

    @SuppressLint("MissingPermission")
    fun start(mediaProjection: MediaProjection): Boolean {
        stop()
        paused = false

        val config = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            // Critical zero-feedback invariant: never capture DarsVoice's own translated speech!
            .excludeUid(Process.myUid())
            .build()

        // Prefer direct 16 kHz capture; fall back to 48 kHz + box-average downsampling if device rejects 16 kHz.
        val candidateRates = listOf(16000, 48000)
        var chosenRecord: AudioRecord? = null
        var chosenRate = 16000

        for (rate in candidateRates) {
            val minBuf = AudioRecord.getMinBufferSize(
                rate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuf <= 0) continue

            val rec = runCatching {
                AudioRecord.Builder()
                    .setAudioPlaybackCaptureConfig(config)
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(rate)
                            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(maxOf(minBuf * 2, rate / 5 * 2))
                    .build()
            }.getOrNull()

            if (rec != null && rec.state == AudioRecord.STATE_INITIALIZED) {
                chosenRecord = rec
                chosenRate = rate
                break
            } else {
                runCatching { rec?.release() }
            }
        }

        if (chosenRecord == null) {
            onError("Could not initialize AudioPlaybackCapture on this Android device.")
            return false
        }

        audioRecord = chosenRecord
        chosenRecord.startRecording()

        captureJob = scope.launch(Dispatchers.IO) {
            val frameSamplesIn = chosenRate / 10 // 100 ms per emitted frame
            val readBuf = ShortArray(frameSamplesIn)
            var silentFrames = 0
            var warnedSilence = false

            try {
                while (isActive) {
                    val read = chosenRecord.read(readBuf, 0, readBuf.size)
                    if (read <= 0) continue
                    if (paused) continue

                    val pcm16k = PcmMath.downsampleTo16k(readBuf, read, chosenRate)
                    if (pcm16k.isEmpty()) continue
                    val rms = PcmMath.computeRmsShortArray(pcm16k)
                    val bytes = PcmMath.shortsToPcm16LeBytes(pcm16k)
                    val durSec = pcm16k.size.toDouble() / PcmMath.INPUT_SAMPLE_RATE.toDouble()

                    onPcm16kFrame(bytes, rms, durSec)

                    if (rms < PcmMath.SILENCE_RMS_THRESHOLD) {
                        silentFrames += 1
                        if (!warnedSilence && silentFrames >= 45) {
                            warnedSilence = true
                            onSilenceWarning(
                                "Captured audio is silent (~4.5s). Press Play in the YouTube app (unmuted). " +
                                    "If YouTube is playing loudly yet stays silent here, this video/app or Android build is restricting AudioPlaybackCapture (e.g., Chrome/WebView sets ALLOW_CAPTURE_BY_SYSTEM)."
                            )
                        }
                    } else {
                        silentFrames = 0
                        warnedSilence = false
                    }
                }
            } catch (e: Exception) {
                onError("Audio capture interrupted: ${e.message ?: "unknown error"}")
            }
        }
        return true
    }

    fun setPaused(isPaused: Boolean) {
        paused = isPaused
    }

    fun stop() {
        captureJob?.cancel()
        captureJob = null
        audioRecord?.let { rec ->
            runCatching {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) rec.stop()
                rec.release()
            }
        }
        audioRecord = null
    }
}
