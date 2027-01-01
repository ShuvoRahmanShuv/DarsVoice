/**
 * Pure original-audio volume, mute, ducking, and player-sync helpers.
 *
 * Guarantees:
 * - Full integer 0..100% range before, during, and after translation (zero 8% floor).
 * - 0% produces exact 0.0 gain and calls YouTube player.mute().
 * - 1%–100% restores unMute() and exact integer setVolume(pct).
 * - Auto-ducking never lifts 0% above 0 and never clamps 1%–2% upward.
 */

export const ORIGINAL_VOLUME_STORAGE_KEY = 'darsvoice_orig_vol_pct_v261';
export const DEFAULT_ORIGINAL_VOLUME_PCT = 5;

export function clampVolumePercent(value, fallback = DEFAULT_ORIGINAL_VOLUME_PCT) {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(Number(fallback) || 0)));
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function toggleMutePercent(currentPct, lastNonZeroPct, fallbackPct = DEFAULT_ORIGINAL_VOLUME_PCT) {
  const cur = clampVolumePercent(currentPct, 0);
  const remembered = clampVolumePercent(lastNonZeroPct, fallbackPct);
  const restore = remembered > 0 ? remembered : clampVolumePercent(fallbackPct, 5) || 5;
  if (cur === 0) {
    return { nextPct: restore, lastNonZeroPct: restore, muted: false };
  }
  return { nextPct: 0, lastNonZeroPct: cur, muted: true };
}

export function computeDuckedGain(userGain, speaking, autoDuck, duckFactor = 0.3) {
  const raw = Number(userGain);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const g = Math.min(1, raw);
  if (speaking && autoDuck) {
    return Math.min(g, g * duckFactor);
  }
  return g;
}

export function applyGainNodeSmooth(gainNode, audioCtx, targetGain, rampSec = 0.02) {
  if (!gainNode?.gain) return;
  const target = Math.max(0, Math.min(1, Number(targetGain) || 0));
  const param = gainNode.gain;
  if (audioCtx && typeof audioCtx.currentTime === 'number' && typeof param.linearRampToValueAtTime === 'function') {
    const now = audioCtx.currentTime;
    try {
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      if (typeof param.setValueAtTime === 'function') param.setValueAtTime(param.value, now);
      if (target === 0 || rampSec <= 0) {
        param.linearRampToValueAtTime(target, now + 0.015);
      } else {
        param.linearRampToValueAtTime(target, now + rampSec);
      }
      return;
    } catch {}
  }
  param.value = target;
}

export function applyVolumeToYouTubePlayer(ytPlayer, percent) {
  const pct = clampVolumePercent(percent, 0);
  const muted = pct === 0;
  if (!ytPlayer) return { pct, muted, applied: false };
  try {
    if (muted) {
      if (typeof ytPlayer.setVolume === 'function') ytPlayer.setVolume(0);
      if (typeof ytPlayer.mute === 'function') ytPlayer.mute();
    } else {
      if (typeof ytPlayer.unMute === 'function') ytPlayer.unMute();
      if (typeof ytPlayer.setVolume === 'function') ytPlayer.setVolume(pct);
    }
    return { pct, muted, applied: true };
  } catch {
    return { pct, muted, applied: false };
  }
}

export function loadStoredOriginalVolumePercent(storage, fallback = DEFAULT_ORIGINAL_VOLUME_PCT) {
  if (!storage) return clampVolumePercent(fallback);
  try {
    const raw = storage.getItem(ORIGINAL_VOLUME_STORAGE_KEY);
    if (raw === null || raw === '') return clampVolumePercent(fallback);
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return clampVolumePercent(fallback);
    return clampVolumePercent(parsed, fallback);
  } catch {
    return clampVolumePercent(fallback);
  }
}

export function saveStoredOriginalVolumePercent(storage, percent) {
  if (!storage) return;
  try {
    storage.setItem(ORIGINAL_VOLUME_STORAGE_KEY, String(clampVolumePercent(percent, 0)));
  } catch {}
}
