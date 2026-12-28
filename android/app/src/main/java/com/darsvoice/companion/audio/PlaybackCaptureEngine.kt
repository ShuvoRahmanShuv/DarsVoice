package com.darsvoice.companion.audio

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.util.Log
import com.darsvoice.companion.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Captures permitted lecture playback audio from BOTH DarsVoice's embedded YouTube
 * WebView (same UID — no excludeUid!) and the external YouTube app when needed.
 *
 * Feedback-loop isolation relies on TranslatedAudioPlayer setting
 * AudioAttributes.ALLOW_CAPTURE_BY_NONE on its AudioTrack rather than excluding
 * our whole app UID (which previously silenced embedded WebView capture).
 */
class PlaybackCaptureEngine(
    private val scope: CoroutineScope,
    private val onPcm16kFrame: (
        pcmBytes: ByteArray,
        rawRms: Float,
        rawPeak: Float,
        sentRms: Float,
        durationSec: Double,
    ) -> Unit,
    private val onSilenceWarning: (friendlyMessage: String, technicalDetail: String) -> Unit,
    private val onError: (message: String) -> Unit,
) {
    companion object {
        private const val TAG = "DarsVoiceCapture"
    }

    private var audioRecord: AudioRecord? = null
    private var captureJob: Job? = null
    @Volatile private var paused = false
    @Volatile private var translatorSpeaking = false

    fun setTranslatorSpeaking(speaking: Boolean) {
        translatorSpeaking = speaking
    }

    @SuppressLint("MissingPermission")
    fun start(mediaProjection: MediaProjection): Boolean {
        stop()
        paused = false

        // Do NOT excludeUid(Process.myUid()): our embedded YouTube WebView runs under this UID.
        // TranslatedAudioPlayer opts out of capture via ALLOW_CAPTURE_BY_NONE.
        val config = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build()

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
            onError("Could not start audio capture on this phone.")
            return false
        }

        audioRecord = chosenRecord
        chosenRecord.startRecording()
        if (BuildConfig.DEBUG) {
            Log.i(TAG, "Capture started @ ${chosenRate}Hz (same-UID enabled, ALLOW_CAPTURE_BY_NONE isolates output)")
        }

        captureJob = scope.launch(Dispatchers.IO) {
            val frameSamplesIn = chosenRate / 10 // 100 ms per frame
            val readBuf = ShortArray(frameSamplesIn)
            var silentFrames = 0
            var warnedSilence = false
            var frameIdx = 0L

            try {
                while (isActive) {
                    val read = chosenRecord.read(readBuf, 0, readBuf.size)
                    if (read <= 0) continue
                    if (paused) continue

                    val rawPcm16k = PcmMath.downsampleTo16k(readBuf, read, chosenRate)
                    if (rawPcm16k.isEmpty()) continue

                    val rawRms = PcmMath.computeRmsShortArray(rawPcm16k)
                    val rawPeak = PcmMath.computePeak(rawPcm16k)
                    val normalized = PcmMath.applyAdaptiveGain(rawPcm16k, rawRms)
                    val sentRms = if (normalized === rawPcm16k) rawRms else PcmMath.computeRmsShortArray(normalized)
                    val bytes = PcmMath.shortsToPcm16LeBytes(normalized)
                    val durSec = normalized.size.toDouble() / PcmMath.INPUT_SAMPLE_RATE.toDouble()

                    frameIdx += 1
                    if (BuildConfig.DEBUG && (frameIdx == 1L || frameIdx % 15L == 0L)) {
                        Log.i(
                            TAG,
                            "frame=$frameIdx rate=$chosenRate rawRms=${"%.4f".format(rawRms)} " +
                                "rawPeak=${"%.4f".format(rawPeak)} sentRms=${"%.4f".format(sentRms)} " +
                                "translatorSpeaking=$translatorSpeaking"
                        )
                    }

                    onPcm16kFrame(bytes, rawRms, rawPeak, sentRms, durSec)

                    if (rawRms < PcmMath.SILENCE_RMS_THRESHOLD) {
                        silentFrames += 1
                        if (!warnedSilence && silentFrames >= 45) {
                            warnedSilence = true
                            onSilenceWarning(
                                "Waiting for sound from the lecture. Make sure the video is playing and its volume is turned up.",
                                "AudioPlaybackCapture received ~4.5s below RMS ${PcmMath.SILENCE_RMS_THRESHOLD} (same-UID WebView or protected stream may be silent)."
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
