package com.darsvoice.companion

import com.darsvoice.companion.audio.PcmMath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

class PcmMathTest {
    @Test
    fun filtersEmptyAndLeadingZeroChunks() {
        assertTrue(PcmMath.isLeadingZeroPcmChunk(byteArrayOf()))
        assertTrue(PcmMath.isLeadingZeroPcmChunk(byteArrayOf(0, 0, 0, 0)))
        assertFalse(PcmMath.isLeadingZeroPcmChunk(byteArrayOf(0, 0, 0, 0, 0)))
        assertFalse(PcmMath.isLeadingZeroPcmChunk(byteArrayOf(1, 0)))
    }

    @Test
    fun downsamples48kTo16kAndPreservesEnergy() {
        val n = 4800 // 100 ms @ 48 kHz
        val src = ShortArray(n) { i ->
            (sin(2.0 * PI * 440.0 * i / 48000.0) * 16000.0).roundToInt().toShort()
        }
        val out = PcmMath.downsampleTo16k(src, n, 48000)
        assertEquals(1600, out.size)
        val rmsIn = PcmMath.computeRmsShortArray(src)
        val rmsOut = PcmMath.computeRmsShortArray(out)
        assertTrue("Expected similar RMS: in=$rmsIn out=$rmsOut", kotlin.math.abs(rmsIn - rmsOut) < 0.05f)
    }

    @Test
    fun roundTripsPcm16LeBytesAndFadeIn() {
        val orig = ShortArray(320) { i -> ((i * 50) - 8000).toShort() }
        val bytes = PcmMath.shortsToPcm16LeBytes(orig)
        val back = PcmMath.pcm16LeBytesToShorts(bytes)
        assertEquals(orig.size, back.size)
        assertEquals(orig[0], back[0])
        assertEquals(orig[123], back[123])
        PcmMath.applyFadeIn(back, 24000)
        assertEquals(0.toShort(), back[0])
    }

    @Test
    fun adaptiveGainBoostsDuckedSpeechAndLeavesSilenceUntouched() {
        val quietSpeech = ShortArray(1600) { i ->
            (sin(2.0 * PI * 300.0 * i / 16000.0) * 700.0).roundToInt().toShort()
        }
        val rawRms = PcmMath.computeRmsShortArray(quietSpeech)
        assertTrue("Expected ducked speech RMS ~0.015, got $rawRms", rawRms in 0.01f..0.025f)
        val boosted = PcmMath.applyAdaptiveGain(quietSpeech, rawRms)
        val boostedRms = PcmMath.computeRmsShortArray(boosted)
        assertTrue("Expected boosted RMS > 0.08, got $boostedRms", boostedRms > 0.08f && boostedRms <= 0.16f)
        assertTrue("Expected no clipping peak <= 1.0", PcmMath.computePeak(boosted) <= 1.0f)

        val silence = ShortArray(1600) { 0 }
        val silenceOut = PcmMath.applyAdaptiveGain(silence, PcmMath.computeRmsShortArray(silence))
        assertEquals(0f, PcmMath.computeRmsShortArray(silenceOut), 0.0001f)
    }
}
