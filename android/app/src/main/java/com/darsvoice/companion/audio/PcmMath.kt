package com.darsvoice.companion.audio

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Pure PCM16 little-endian audio math shared by capture, playback, and JVM unit tests.
 */
object PcmMath {
    const val INPUT_SAMPLE_RATE = 16000
    const val OUTPUT_SAMPLE_RATE = 24000
    const val SILENCE_RMS_THRESHOLD = 0.0015f
    const val ADAPTIVE_GAIN_MIN_RMS = 0.00025f
    const val SPEECH_RMS_THRESHOLD = 0.010f

    fun computeRmsPcm16Le(bytes: ByteArray, length: Int = bytes.size): Float {
        val sampleCount = length / 2
        if (sampleCount <= 0) return 0f
        var sumSq = 0.0
        var i = 0
        while (i + 1 < sampleCount * 2) {
            val lo = bytes[i].toInt() and 0xFF
            val hi = bytes[i + 1].toInt()
            val sample = ((hi shl 8) or lo).toShort().toDouble() / 32768.0
            sumSq += sample * sample
            i += 2
        }
        return sqrt(sumSq / sampleCount).toFloat()
    }

    fun computeRmsShortArray(samples: ShortArray, count: Int = samples.size): Float {
        if (count <= 0) return 0f
        var sumSq = 0.0
        for (i in 0 until count) {
            val s = samples[i].toDouble() / 32768.0
            sumSq += s * s
        }
        return sqrt(sumSq / count).toFloat()
    }

    fun computePeak(samples: ShortArray, count: Int = samples.size): Float {
        if (count <= 0) return 0f
        var peak = 0
        for (i in 0 until count) {
            val absVal = kotlin.math.abs(samples[i].toInt())
            if (absVal > peak) peak = absVal
        }
        return (peak.toDouble() / 32768.0).coerceIn(0.0, 1.0).toFloat()
    }

    /**
     * Boosts quiet ducked speech (including 1–2% embedded video volume) toward [targetRms]
     * with a 0.92 peak limiter so live translation stays accurate, while leaving digital
     * silence untouched.
     */
    fun applyAdaptiveGain(
        samples: ShortArray,
        rawRms: Float,
        targetRms: Float = 0.11f,
        maxGain: Float = 32.0f,
    ): ShortArray {
        if (samples.isEmpty() || rawRms < ADAPTIVE_GAIN_MIN_RMS) {
            return samples
        }
        val peak = computePeak(samples)
        val peakCeilingGain = if (peak > 0.00001f) 0.92f / peak else maxGain
        val gain = minOf((targetRms / rawRms).coerceIn(1.0f, maxGain), peakCeilingGain).coerceAtLeast(1.0f)
        if (gain <= 1.02f) return samples
        return ShortArray(samples.size) { i ->
            (samples[i] * gain).roundToInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
    }

    /**
     * Discard empty or <= 4-byte all-zero leading chunks (official Gemini Live rule).
     */
    fun isLeadingZeroPcmChunk(bytes: ByteArray): Boolean {
        if (bytes.isEmpty()) return true
        if (bytes.size > 4) return false
        return bytes.all { it.toInt() == 0 }
    }

    /**
     * Decode little-endian Int16 PCM bytes into ShortArray samples.
     */
    fun pcm16LeBytesToShorts(bytes: ByteArray): ShortArray {
        val n = bytes.size / 2
        val out = ShortArray(n)
        for (i in 0 until n) {
            val lo = bytes[i * 2].toInt() and 0xFF
            val hi = bytes[i * 2 + 1].toInt()
            out[i] = ((hi shl 8) or lo).toShort()
        }
        return out
    }

    /**
     * Encode ShortArray samples to little-endian Int16 PCM bytes.
     */
    fun shortsToPcm16LeBytes(samples: ShortArray, count: Int = samples.size): ByteArray {
        val out = ByteArray(count * 2)
        for (i in 0 until count) {
            val v = samples[i].toInt()
            out[i * 2] = (v and 0xFF).toByte()
            out[i * 2 + 1] = ((v ushr 8) and 0xFF).toByte()
        }
        return out
    }

    /**
     * Box-average anti-alias downsampler from arbitrary input rate (e.g. 48 kHz) to 16 kHz.
     */
    fun downsampleTo16k(input: ShortArray, inputLength: Int, inputSampleRate: Int): ShortArray {
        if (inputLength <= 0 || inputSampleRate <= 0) return ShortArray(0)
        if (inputSampleRate == INPUT_SAMPLE_RATE) {
            return input.copyOf(inputLength)
        }
        val ratio = inputSampleRate.toDouble() / INPUT_SAMPLE_RATE.toDouble()
        val outLen = (inputLength / ratio).toInt()
        if (outLen <= 0) return ShortArray(0)
        val out = ShortArray(outLen)
        for (i in 0 until outLen) {
            val start = (i * ratio).toInt()
            val end = maxOf(start + 1, minOf(inputLength, ((i + 1) * ratio).toInt()))
            var acc = 0L
            for (j in start until end) {
                acc += input[j].toLong()
            }
            val avg = (acc.toDouble() / (end - start)).roundToInt()
            out[i] = avg.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }

    /**
     * Gentle 8 ms cosine fade-in when resuming playback from silence to prevent clicks.
     */
    fun applyFadeIn(samples: ShortArray, sampleRate: Int = OUTPUT_SAMPLE_RATE) {
        if (samples.size < 16) return
        val fadeLen = minOf(((sampleRate * 8) / 1000).coerceAtLeast(8), samples.size / 4)
        for (i in 0 until fadeLen) {
            val w = 0.5 * (1.0 - cos((PI * i) / fadeLen))
            samples[i] = (samples[i] * w).roundToInt().toShort()
        }
    }
}
