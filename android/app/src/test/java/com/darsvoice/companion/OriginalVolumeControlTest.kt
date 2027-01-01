package com.darsvoice.companion

import com.darsvoice.companion.audio.PcmMath
import com.darsvoice.companion.util.OriginalVolumeControl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

class OriginalVolumeControlTest {
    @Test
    fun supportsFullZeroToHundredRangeWithoutEightPercentFloor() {
        val required = listOf(0, 1, 2, 5, 8, 10, 25, 50, 75, 100)
        for (pct in required) {
            val fraction = OriginalVolumeControl.normalizeFraction(pct / 100f)
            assertEquals("Expected exact $pct%", pct, OriginalVolumeControl.toPercent(fraction))
            assertEquals(pct == 0, OriginalVolumeControl.shouldMute(pct))
        }
        assertEquals(0, OriginalVolumeControl.toPercent(-0.5f))
        assertEquals(100, OriginalVolumeControl.toPercent(1.5f))
        assertEquals(0, OriginalVolumeControl.toPercent(Float.NaN))
    }

    @Test
    fun muteAndUnmuteRestorePreviousNonZeroVolume() {
        val (muted, remembered) = OriginalVolumeControl.toggleMute(currentPercent = 2, lastNonZeroPercent = 22)
        assertEquals(0, muted)
        assertEquals(2, remembered)
        assertTrue(OriginalVolumeControl.shouldMute(muted))

        val (restored, stillRemembered) = OriginalVolumeControl.toggleMute(currentPercent = 0, lastNonZeroPercent = remembered)
        assertEquals(2, restored)
        assertEquals(2, stillRemembered)
        assertFalse(OriginalVolumeControl.shouldMute(restored))
    }

    @Test
    fun adaptiveGainBoostsOneAndTwoPercentSpeechAndKeepsTrueSilenceZero() {
        val onePercent = ShortArray(1600) { i ->
            (sin(2.0 * PI * 300.0 * i / 16000.0) * 140.0).roundToInt().toShort()
        }
        val rawRms = PcmMath.computeRmsShortArray(onePercent)
        assertTrue("Expected quiet 1–2% speech RMS ~0.003, got $rawRms", rawRms in 0.001f..0.006f)
        val boosted = PcmMath.applyAdaptiveGain(onePercent, rawRms)
        val boostedRms = PcmMath.computeRmsShortArray(boosted)
        assertTrue("Expected boosted RMS significantly above raw, got $boostedRms", boostedRms > 0.05f)
        assertTrue("Expected peak limited <= 0.95", PcmMath.computePeak(boosted) <= 0.95f)

        val silence = ShortArray(1600) { 0 }
        val silenceOut = PcmMath.applyAdaptiveGain(silence, PcmMath.computeRmsShortArray(silence))
        assertEquals(0f, PcmMath.computeRmsShortArray(silenceOut), 0.00001f)
    }
}
