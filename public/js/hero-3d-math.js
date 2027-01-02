/**
 * DarsVoice v2.6.2 — Pure 3D Choreography & Exact WebGL-to-CSS3D Projection Math.
 *
 * Zero Three.js import so isolated Node unit tests can mathematically prove
 * exact corner-by-corner alignment between WebGL device screen bezels and the
 * projected live YouTube DOM video plane (to sub-pixel precision).
 */

export const DEVICE_KEYS = ['laptop', 'tablet', 'phone'];
export const FOCUS_HOLD_MS = 4800;
export const TRANSITION_MS = 1050;
export const MONTAGE_HOLD_MS = 1900;
export const CROSSFADE_MS = 420;
export const SCHOLARS_PER_DEVICE = 2;
export const DEVICE_PRECUE_MS = 380;
export const CSS_SCALE_PX_PER_UNIT = 200;
export const HERO_FOV_DEG = 34;

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function nextScholarIndex(currentIdx, count) {
  if (!Number.isInteger(count) || count <= 0) return 0;
  return (((Number(currentIdx) || 0) + 1) % count + count) % count;
}

/**
 * Computes the next safe in-buffer seek target so YouTube never stalls past
 * its currently buffered DASH window during progressive seeking.
 */
export function computeStepSeekHop(currentSec, targetSec, bufferedSec) {
  const cur = Number.isFinite(currentSec) ? currentSec : 0;
  const tgt = Number.isFinite(targetSec) ? targetSec : 0;
  const buf = Number.isFinite(bufferedSec) ? bufferedSec : 0;
  if (cur >= tgt - 0.35) return tgt;
  return Math.min(tgt, Math.max(cur + 10, buf - 2.0));
}

export function isTimeInClipStartWindow(currentSec, clipStartSec, tolBefore = 0.25, tolAfter = 0.85) {
  return (
    Number.isFinite(currentSec) &&
    Number.isFinite(clipStartSec) &&
    currentSec >= clipStartSec - tolBefore &&
    currentSec <= clipStartSec + tolAfter
  );
}

export function validateScholarClipEntry(entry) {
  if (!entry || typeof entry !== 'object') return { ok: false, reason: 'missing-entry' };
  const vid = String(entry.videoId || entry.youtubeVideoId || '');
  if (!YT_ID_RE.test(vid)) return { ok: false, reason: 'invalid-video-id' };
  const preroll = Number(entry.prerollStartMs);
  const start = Number(entry.clipStartMs);
  const end = Number(entry.clipEndMs);
  if (!Number.isFinite(preroll) || !Number.isFinite(start) || !Number.isFinite(end)) {
    return { ok: false, reason: 'invalid-timestamps' };
  }
  if (start <= 0) return { ok: false, reason: 'clip-start-must-be-positive' };
  if (preroll < 0 || preroll >= start) return { ok: false, reason: 'invalid-preroll' };
  const dur = end - start;
  if (dur < 1000 || dur > 2200) return { ok: false, reason: 'clip-duration-out-of-range' };
  if (end > 58500) return { ok: false, reason: 'clip-end-exceeds-safe-window' };
  return { ok: true, reason: null };
}

/**
 * Validates a locally hosted scholar montage segment entry including required
 * open-reuse / CC BY provenance and attribution fields.
 */
export function validateLocalScholarEntry(entry) {
  if (!entry || typeof entry !== 'object') return { ok: false, reason: 'missing-entry' };
  if (entry.status !== 'acquired') return { ok: false, reason: 'not-acquired' };
  if (typeof entry.id !== 'string' || entry.id.trim().length === 0) return { ok: false, reason: 'missing-id' };
  if (typeof entry.displayName !== 'string' || entry.displayName.trim().length === 0) {
    return { ok: false, reason: 'missing-display-name' };
  }
  const start = Number(entry.montageStartMs);
  const end = Number(entry.montageEndMs);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    return { ok: false, reason: 'invalid-montage-bounds' };
  }
  const dur = end - start;
  if (dur < 1000 || dur > 2500) return { ok: false, reason: 'montage-duration-out-of-range' };
  for (const field of ['sourceUrl', 'license', 'attribution']) {
    if (typeof entry[field] !== 'string' || entry[field].trim().length < 4) {
      return { ok: false, reason: `missing-${field}` };
    }
  }
  return { ok: true, reason: null };
}

/**
 * Deterministically maps `<video>.currentTime` onto the active scholar segment
 * plus the normalized dissolve phase (`crossfadeT` in 0..1) near each cut so
 * 3D camera breathing and device sweeps stay frame-locked with zero drift.
 */
export function resolveMontageSegment(currentTimeSec, segments, crossfadeMs = 400) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { index: -1, segment: null, elapsedMs: 0, remainingMs: 0, durationMs: 0, inCrossfade: false, crossfadeT: 0 };
  }
  const totalMs = Number(segments[segments.length - 1].montageEndMs) || 0;
  const rawMs = Number.isFinite(currentTimeSec) ? Math.max(0, currentTimeSec * 1000) : 0;
  const tMs = totalMs > 0 ? rawMs % totalMs : rawMs;

  let index = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    if (tMs >= s.montageStartMs && tMs < s.montageEndMs) {
      index = i;
      break;
    }
  }
  const seg = segments[index];
  const durationMs = Math.max(1, seg.montageEndMs - seg.montageStartMs);
  const elapsedMs = Math.max(0, tMs - seg.montageStartMs);
  const remainingMs = Math.max(0, seg.montageEndMs - tMs);
  const xfade = Math.max(0, Number(crossfadeMs) || 0);
  let inCrossfade = false;
  let crossfadeT = 0;
  if (xfade > 0 && remainingMs <= xfade) {
    inCrossfade = true;
    crossfadeT = clamp01((xfade - remainingMs) / xfade);
  }
  return { index, segment: seg, elapsedMs, remainingMs, durationMs, inCrossfade, crossfadeT };
}

/**
 * Pure RFC 9110 single byte-range parser for HTTP 206 media serving.
 */
export function parseByteRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !Number.isInteger(totalSize) || totalSize <= 0) return null;
  const trimmed = String(rangeHeader).trim();
  if (!/^bytes=\d*-\d*$/i.test(trimmed)) return null;
  const [startStr, endStr] = trimmed.replace(/^bytes=/i, '').split('-');
  if (!startStr && !endStr) return null;
  let start = startStr ? Number.parseInt(startStr, 10) : 0;
  let end = endStr ? Math.min(Number.parseInt(endStr, 10), totalSize - 1) : totalSize - 1;
  if (!startStr && endStr) {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return null;
  }
  return { start, end, length: end - start + 1 };
}

export function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutQuart(t) {
  const x = clamp01(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

export function easeInOutQuint(t) {
  const x = clamp01(t);
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

/**
 * Exact resting choreography poses for Laptop (0), Tablet (1), Smartphone (2).
 *
 * role 0 = spotlight foreground hero
 * role 1 = mid-depth supporting right wing
 * role 2 = far-depth supporting left wing
 *
 * Camera sits around (0, 0.34, 7.65) on desktop / (0, 0.28, 7.25) on mobile
 * looking at (0, 0.04, 0). All three devices always stay coherently inside the
 * same studio scene with realistic relative proportions and zero collisions.
 */
const DESKTOP_ROLE_POSES = {
  0: {
    // Laptop (wider physical body — stays prominent without swallowing neighbors)
    0: { x: 0.0, y: 0.12, z: 1.05, rotX: 0.03, rotY: -0.07, rotZ: 0.0, scale: 0.9 },
    1: { x: 3.15, y: 0.26, z: -1.75, rotX: 0.04, rotY: -0.44, rotZ: -0.015, scale: 0.54 },
    2: { x: -3.22, y: 0.3, z: -2.05, rotX: 0.04, rotY: 0.46, rotZ: 0.015, scale: 0.52 },
  },
  1: {
    // Tablet
    0: { x: 0.0, y: 0.08, z: 1.45, rotX: 0.025, rotY: 0.06, rotZ: 0.0, scale: 0.98 },
    1: { x: 2.95, y: 0.18, z: -1.65, rotX: 0.04, rotY: -0.42, rotZ: -0.015, scale: 0.58 },
    2: { x: -3.12, y: 0.26, z: -2.05, rotX: 0.04, rotY: 0.44, rotZ: 0.015, scale: 0.56 },
  },
  2: {
    // Smartphone
    0: { x: 0.0, y: 0.08, z: 2.25, rotX: 0.02, rotY: -0.05, rotZ: 0.0, scale: 1.04 },
    1: { x: 2.55, y: 0.2, z: -1.45, rotX: 0.04, rotY: -0.38, rotZ: -0.015, scale: 0.64 },
    2: { x: -2.68, y: 0.24, z: -1.75, rotX: 0.04, rotY: 0.4, rotZ: 0.015, scale: 0.62 },
  },
};

const MOBILE_ROLE_POSES = {
  0: {
    0: { x: 0.0, y: 0.1, z: 0.65, rotX: 0.03, rotY: -0.05, rotZ: 0.0, scale: 0.72 },
    1: { x: 1.78, y: 0.32, z: -2.1, rotX: 0.04, rotY: -0.44, rotZ: -0.018, scale: 0.4 },
    2: { x: -1.82, y: 0.36, z: -2.35, rotX: 0.04, rotY: 0.46, rotZ: 0.018, scale: 0.38 },
  },
  1: {
    0: { x: 0.0, y: 0.06, z: 1.0, rotX: 0.025, rotY: 0.04, rotZ: 0.0, scale: 0.8 },
    1: { x: 1.72, y: 0.24, z: -1.95, rotX: 0.04, rotY: -0.42, rotZ: -0.018, scale: 0.42 },
    2: { x: -1.76, y: 0.32, z: -2.25, rotX: 0.04, rotY: 0.42, rotZ: 0.018, scale: 0.4 },
  },
  2: {
    0: { x: 0.0, y: 0.06, z: 1.8, rotX: 0.02, rotY: -0.04, rotZ: 0.0, scale: 0.88 },
    1: { x: 1.56, y: 0.26, z: -1.85, rotX: 0.04, rotY: -0.4, rotZ: -0.015, scale: 0.45 },
    2: { x: -1.62, y: 0.3, z: -2.15, rotX: 0.04, rotY: 0.4, rotZ: 0.015, scale: 0.43 },
  },
};

export function getRestingPose(deviceIdx, focusIdx, isMobile = false) {
  const role = ((deviceIdx - focusIdx) % 3 + 3) % 3;
  const table = isMobile ? MOBILE_ROLE_POSES : DESKTOP_ROLE_POSES;
  return { ...table[deviceIdx][role] };
}

/**
 * Computes interpolated pose along a smooth curved 3D trajectory between
 * `prevFocusIdx` and `nextFocusIdx` with gentle idle floating motion.
 */
export function computeDevicePose(deviceIdx, prevFocusIdx, nextFocusIdx, transitionT, timeSec = 0, isMobile = false, idleMotion = true) {
  const from = getRestingPose(deviceIdx, prevFocusIdx, isMobile);
  const to = getRestingPose(deviceIdx, nextFocusIdx, isMobile);
  const isTransitioning = prevFocusIdx !== nextFocusIdx && transitionT < 1;
  const e = isTransitioning ? easeInOutQuart(transitionT) : 1;

  // Curved depth sweep so incoming and outgoing devices gracefully clear each other
  const arc = isTransitioning ? Math.sin(e * Math.PI) : 0;
  const fromRole = ((deviceIdx - prevFocusIdx) % 3 + 3) % 3;
  const toRole = ((deviceIdx - nextFocusIdx) % 3 + 3) % 3;

  let zArc = 0;
  let yArc = 0;
  let rotYArc = 0;
  if (arc > 0) {
    if (toRole === 0) {
      // Advancing hero glides softly over an elevated front curve
      zArc = 0.28 * arc;
      yArc = 0.14 * arc;
      rotYArc = 0.06 * arc;
    } else if (fromRole === 0) {
      // Exiting hero dips subtly behind so incoming device never clips it
      zArc = -0.34 * arc;
      yArc = -0.06 * arc;
      rotYArc = -0.08 * arc;
    } else {
      // Background devices drift gently along the rear depth curve
      zArc = -0.46 * arc;
      yArc = 0.18 * arc;
    }
  }

  const idleAmp = idleMotion ? 1 : 0;
  const phase = deviceIdx * 2.094 + timeSec * 0.72;
  const floatY = idleAmp * Math.sin(phase) * (toRole === 0 ? 0.036 : 0.052);
  const swayY = idleAmp * Math.cos(phase * 0.7) * (toRole === 0 ? 0.022 : 0.032);
  const swayX = idleAmp * Math.sin(phase * 0.55) * 0.014;

  return {
    x: lerp(from.x, to.x, e),
    y: lerp(from.y, to.y, e) + yArc + floatY,
    z: lerp(from.z, to.z, e) + zArc,
    rotX: lerp(from.rotX, to.rotX, e) + swayX,
    rotY: lerp(from.rotY, to.rotY, e) + rotYArc + swayY,
    rotZ: lerp(from.rotZ, to.rotZ, e),
    scale: lerp(from.scale, to.scale, e),
  };
}

/**
 * Coordinates single-video handoff across a 3D focus transition so the live
 * video never bleeds across two devices or fights bezels while rotating.
 */
export function computeVideoHandoff(prevFocusIdx, nextFocusIdx, transitionT) {
  if (prevFocusIdx === nextFocusIdx || transitionT >= 1) {
    return { attachIdx: nextFocusIdx, opacity: 1 };
  }
  const t = clamp01(transitionT);
  if (t <= 0) {
    return { attachIdx: prevFocusIdx, opacity: 1 };
  }
  if (t < 0.36) {
    return { attachIdx: prevFocusIdx, opacity: 1 - easeInOutCubic(t / 0.36) };
  }
  if (t < 0.42) {
    return { attachIdx: nextFocusIdx, opacity: 0 };
  }
  return { attachIdx: nextFocusIdx, opacity: easeInOutCubic(clamp01((t - 0.42) / 0.44)) };
}

/**
 * Synchronized commercial camera pose: subtle ambient drift, smooth dolly-back
 * and pan anticipation on 3D device sweeps, and gentle breathing push-in on
 * same-device crossfades.
 */
export function computeCameraPose(
  prevFocusIdx,
  nextFocusIdx,
  transitionT,
  crossfadeT = 0,
  timeSec = 0,
  isMobile = false,
  idleMotion = true
) {
  const baseY = isMobile ? 0.3 : 0.34;
  const baseZ = isMobile ? 8.35 : 8.65;
  const driftX = idleMotion ? Math.sin(timeSec * 0.36) * 0.13 : 0;
  const driftY = idleMotion ? Math.cos(timeSec * 0.29) * 0.05 : 0;

  let dollyZ = 0;
  let panX = 0;
  let liftY = 0;
  if (prevFocusIdx !== nextFocusIdx && transitionT > 0 && transitionT < 1) {
    const e = easeInOutQuart(transitionT);
    const arc = Math.sin(e * Math.PI);
    dollyZ += arc * 0.42;
    panX += arc * 0.22;
    liftY += arc * 0.05;
  }

  if (crossfadeT > 0 && crossfadeT < 1) {
    dollyZ -= Math.sin(clamp01(crossfadeT) * Math.PI) * 0.09;
  }

  return {
    x: driftX + panX,
    y: baseY + driftY + liftY,
    z: baseZ + dollyZ,
    lookAtY: isMobile ? 0.0 : -0.02,
  };
}

/**
 * Computes estimated time until a queued scholar must appear on screen so
 * silent HUD-fade prerolling starts just-in-time without stalling decoders.
 */
export function computePrerollEtaMs(remainingActiveMs, turnsAhead, clipDurationMs = MONTAGE_HOLD_MS) {
  const rem = Number.isFinite(remainingActiveMs) ? Math.max(0, remainingActiveMs) : 0;
  const turns = Math.max(0, Math.floor(Number(turnsAhead) || 0));
  const dur = Number.isFinite(clipDurationMs) && clipDurationMs > 0 ? clipDurationMs : MONTAGE_HOLD_MS;
  return rem + Math.max(0, turns - 1) * dur;
}

/**
 * Deterministic sequential scholar picker for recycled player pool slots.
 * Skips failed scholars and returns -1 only if all scholars have failed.
 */
export function selectNextRecycleScholar(lastAssignedIdx, totalScholars, failedSet) {
  if (!Number.isInteger(totalScholars) || totalScholars <= 0) return -1;
  const failed = failedSet instanceof Set ? failedSet : new Set(Array.isArray(failedSet) ? failedSet : []);
  let candidate = nextScholarIndex(lastAssignedIdx, totalScholars);
  for (let i = 0; i < totalScholars; i += 1) {
    if (!failed.has(candidate)) return candidate;
    candidate = nextScholarIndex(candidate, totalScholars);
  }
  return -1;
}

/**
 * Column-major 4x4 matrix multiplication: out = A * B
 */
export function mulMat4(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function fmt(n) {
  return Math.abs(n) < 1e-10 ? '0' : n.toFixed(7);
}

/**
 * Computes exact CSS `perspective` + `matrix3d(...)` placing a centered DOM
 * plane of dimensions (worldW * cssScale) × (worldH * cssScale) pixel-for-pixel
 * onto a Three.js screen plane at `objectWorldElements`.
 *
 * Mathematical identity:
 *   p_cam_gl = M_v * M_w * diag(1/s, -1/s, 1/s, 1) * (px, py, 0, 1)
 *   p_css    = diag(fovPx, -fovPx, fovPx, 1) * p_cam_gl + (0, 0, fovPx, 0)
 *   perspective(fovPx) divides (x, y) by (1 - z/fovPx) = -p_cam_gl.z, yielding:
 *     x_px =  fovPx * p_cam_gl.x / (-p_cam_gl.z)
 *     y_px = -fovPx * p_cam_gl.y / (-p_cam_gl.z)
 *   which matches WebGL PerspectiveCamera projection to machine epsilon.
 */
export function computeCss3dMatrix(
  cameraWorldInverseElements,
  objectWorldElements,
  fovDeg,
  stageH,
  cssScale = CSS_SCALE_PX_PER_UNIT
) {
  const fovRad = (fovDeg * Math.PI) / 180;
  const fovPx = (0.5 / Math.tan(fovRad / 2)) * stageH;
  const sIn = 1 / cssScale;

  // M_rel = M_v * M_w (column-major)
  const rel = mulMat4(cameraWorldInverseElements, objectWorldElements);

  // Apply S_out = diag(fovPx, -fovPx, fovPx, 1) on left, S_in = diag(sIn, -sIn, sIn, 1) on right,
  // and +fovPx to Z translation (element [14]) so CSS perspective(fovPx) divides by -p_cam_gl.z.
  const m = [
    rel[0] * fovPx * sIn,
    rel[1] * -fovPx * sIn,
    rel[2] * fovPx * sIn,
    rel[3] * sIn,

    rel[4] * fovPx * -sIn,
    rel[5] * -fovPx * -sIn,
    rel[6] * fovPx * -sIn,
    rel[7] * -sIn,

    rel[8] * fovPx * sIn,
    rel[9] * -fovPx * sIn,
    rel[10] * fovPx * sIn,
    rel[11] * sIn,

    rel[12] * fovPx,
    rel[13] * -fovPx,
    rel[14] * fovPx + fovPx,
    rel[15],
  ];

  return {
    fovPx,
    matrix: m,
    cssTransform: `translate(-50%, -50%) matrix3d(${m.map(fmt).join(',')})`,
  };
}

/**
 * Projects a local screen corner `(px, py)` through both the WebGL camera math
 * and CSS3D matrix math for isolated alignment assertions.
 */
export function projectCornerWithCss3d(matrix, fovPx, px, py) {
  const x = matrix[0] * px + matrix[4] * py + matrix[12];
  const y = matrix[1] * px + matrix[5] * py + matrix[13];
  const z = matrix[2] * px + matrix[6] * py + matrix[14];
  const w = 1 - z / fovPx;
  return { x: x / w, y: y / w };
}
