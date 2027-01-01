package com.darsvoice.companion.util

import kotlin.math.roundToInt

/**
 * Pure original-audio volume and mute helpers shared by the Android UI,
 * MainActivity, and JVM unit tests. Never imposes an artificial minimum
 * floor (such as 8%) during active translation sessions.
 */
object OriginalVolumeControl {
    const val DEFAULT_NON_ZERO_PERCENT = 22

    fun toPercent(fraction: Float): Int {
        if (!fraction.isFinite()) return 0
        return (fraction.coerceIn(0f, 1f) * 100f).roundToInt().coerceIn(0, 100)
    }

    fun normalizeFraction(fraction: Float): Float = toPercent(fraction) / 100f

    fun shouldMute(percent: Int): Boolean = percent.coerceIn(0, 100) == 0

    /**
     * Returns (nextPercent, nextLastNonZeroPercent).
     * Mutating to 0% remembers the previous nonzero volume so Unmute restores it exactly.
     */
    fun toggleMute(
        currentPercent: Int,
        lastNonZeroPercent: Int,
        fallbackPercent: Int = DEFAULT_NON_ZERO_PERCENT,
    ): Pair<Int, Int> {
        val cur = currentPercent.coerceIn(0, 100)
        val remembered = if (lastNonZeroPercent in 1..100) lastNonZeroPercent else fallbackPercent.coerceIn(1, 100)
        return if (cur == 0) {
            remembered to remembered
        } else {
            0 to cur
        }
    }
}
