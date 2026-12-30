/**
 * DarsVoice v2.5 — Shared Pure Web Crypto Auth, OIDC Verification & Validation Module.
 *
 * Zero Node-only imports so `server/index.mjs` (Node 24) and `worker/src/index.mjs`
 * (Cloudflare Workers) share identical cryptographic and validation logic.
 *
 * Security invariants:
 *   - Uses standard Web Crypto API (`crypto.getRandomValues`, `crypto.subtle`) only.
 *   - Verifies Google ID tokens strictly with RS256 against Google's JWKS.
 *   - Rejects `alg: none`, symmetric confusion, missing kid, wrong iss/aud/nonce,
 *     expired tokens, and unverified emails.
 *   - Allows ONLY relative allowlisted returnTo paths (blocks open redirects).
 *   - Strictly validates saved work-session payloads (blocks mass assignment & XSS URLs).
 */

export const SESSION_COOKIE_NAME = 'dv_session';
export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = Object.freeze(['https://accounts.google.com', 'accounts.google.com']);

const ALLOWED_RETURN_PATHS = new Set(['/', '/dars-room', '/dars-room.html']);
const ALLOWED_MODES = new Set(['direct-live', 'modular-studio']);
const ALLOWED_SOURCES = new Set(['ar', 'bn', 'en', 'auto']);
const ALLOWED_TARGETS = new Set(['en', 'bn']);
const ALLOWED_MALE_VOICES = new Set([
  'auto',
  'Charon', 'Orus', 'Alnilam', 'Algieba', 'Fenrir', 'Iapetus', 'Puck',
  'gemini_charon', 'gemini_orus', 'gemini_alnilam', 'gemini_algieba', 'gemini_fenrir', 'gemini_puck',
  'kokoro_en_george', 'kokoro_en_michael', 'libra_en_bob', 'libra_en_omar', 'piper_en_joe',
  'libra_bn_omar', 'piper_bn_spk0', 'piper_bn_spk1',
]);
const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com',
]);

// In-memory JWKS cache (isolate-local, TTL 1 hour)
let _jwksCache = { keys: null, fetchedAtMs: 0 };

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u) {
  const s = String(b64u || '');
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('Invalid base64url encoding');
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJwtJsonPart(b64u) {
  const bytes = base64UrlToBytes(b64u);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export function randomBase64Url(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(String(input ?? ''));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let hex = '';
  for (let i = 0; i < digest.length; i += 1) hex += digest[i].toString(16).padStart(2, '0');
  return hex;
}

export async function sha256Base64Url(input) {
  const data = new TextEncoder().encode(String(input ?? ''));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return bytesToBase64Url(digest);
}

export function timingSafeEqualStr(a, b) {
  const ab = new TextEncoder().encode(String(a ?? ''));
  const bb = new TextEncoder().encode(String(b ?? ''));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export function parseCookies(cookieHeader) {
  const out = Object.create(null);
  const raw = String(cookieHeader || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function serializeSessionCookie(value, {
  isHttps = false,
  crossSite = false,
  maxAgeSec = 14 * 24 * 3600,
  clear = false,
} = {}) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(String(value || ''))}`,
    'Path=/',
    'HttpOnly',
    clear ? 'Max-Age=0' : `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttps && crossSite) {
    parts.push('SameSite=None', 'Secure');
  } else if (isHttps) {
    parts.push('SameSite=Lax', 'Secure');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function sanitizeReturnTo(raw, fallback = '/dars-room') {
  const s = String(raw || '').trim();
  if (!s || s.length > 200) return fallback;
  // Block protocol-relative URLs, backslashes, CR/LF/control chars, or schemes
  if (!s.startsWith('/') || s.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(s)) {
    return fallback;
  }
  let parsed;
  try {
    parsed = new URL(s, 'http://local.invalid');
  } catch {
    return fallback;
  }
  if (parsed.origin !== 'http://local.invalid') return fallback;
  if (!ALLOWED_RETURN_PATHS.has(parsed.pathname)) return fallback;
  parsed.searchParams.delete('auth_error');
  parsed.searchParams.delete('auth');
  const qs = parsed.searchParams.toString();
  return qs ? `${parsed.pathname}?${qs}` : parsed.pathname;
}

export function isAllowedRedirectUri(uri, allowlist = []) {
  const target = String(uri || '').trim();
  if (!target) return false;
  return allowlist.some((allowed) => String(allowed || '').trim() === target);
}

export function buildGoogleAuthorizeUrl({ clientId, redirectUri, state, nonce, codeChallenge }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function sanitizeHttpsAvatarUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.length > 400) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function clearJwksCacheForTests() {
  _jwksCache = { keys: null, fetchedAtMs: 0 };
}

async function fetchGoogleJwks(jwksFetcher) {
  const now = Date.now();
  if (jwksFetcher) {
    const data = await jwksFetcher();
    return Array.isArray(data?.keys) ? data.keys : [];
  }
  if (_jwksCache.keys && now - _jwksCache.fetchedAtMs < 3600_000) {
    return _jwksCache.keys;
  }
  const res = await fetch(GOOGLE_JWKS_ENDPOINT, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS (HTTP ${res.status})`);
  }
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  _jwksCache = { keys, fetchedAtMs: now };
  return keys;
}

export async function verifyGoogleIdToken({
  idToken,
  expectedClientId,
  expectedNonce,
  jwksFetcher = null,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing ID token.');
  }
  if (!expectedClientId) {
    throw new Error('Missing expected Google client ID.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT structure.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  let sigBytes;
  try {
    header = decodeJwtJsonPart(headerB64);
    payload = decodeJwtJsonPart(payloadB64);
  } catch {
    throw new Error('Malformed JWT encoding.');
  }

  // Strictly require RS256 and key identifier (prevents alg:none and HS256 confusion)
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported or unsigned JWT algorithm.');
  }

  try {
    sigBytes = base64UrlToBytes(sigB64);
  } catch {
    throw new Error('Malformed JWT encoding.');
  }

  const keys = await fetchGoogleJwks(jwksFetcher);
  let jwk = keys.find((k) => k && k.kid === header.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256'));
  if (!jwk && !jwksFetcher) {
    // One cache-busting refetch on key rotation
    _jwksCache = { keys: null, fetchedAtMs: 0 };
    const freshKeys = await fetchGoogleJwks(null);
    jwk = freshKeys.find((k) => k && k.kid === header.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256'));
  }
  if (!jwk) {
    throw new Error('Unknown JWT signing key.');
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigValid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, sigBytes, signingInput);
  if (!sigValid) {
    throw new Error('Invalid ID token signature.');
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid ID token payload.');
  }
  if (!GOOGLE_ISSUERS.includes(payload.iss)) {
    throw new Error('Invalid ID token issuer.');
  }
  if (payload.aud !== expectedClientId) {
    throw new Error('Invalid ID token audience.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - 30) {
    throw new Error('ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    throw new Error('ID token issued-at timestamp invalid.');
  }
  if (!expectedNonce || typeof payload.nonce !== 'string' || !timingSafeEqualStr(payload.nonce, expectedNonce)) {
    throw new Error('ID token nonce mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255) {
    throw new Error('Missing Google account subject.');
  }
  if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.email.trim()) {
    throw new Error('Google account email is not verified.');
  }

  const displayName = String(payload.name || payload.email.split('@')[0] || 'DarsVoice User')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 80);

  return {
    sub: payload.sub.trim(),
    email: payload.email.trim().toLowerCase().slice(0, 200),
    emailVerified: true,
    displayName,
    avatarUrl: sanitizeHttpsAvatarUrl(payload.picture),
  };
}

export function validateYouTubeSourceUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: true, value: null };
  if (s.length > 300) return { ok: false, error: 'Source URL exceeds 300 characters.' };
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { ok: false, error: 'Source URL must use https://.' };
    }
    if (!ALLOWED_YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) {
      return { ok: false, error: 'Source URL must be a valid YouTube link.' };
    }
    return { ok: true, value: u.toString() };
  } catch {
    return { ok: false, error: 'Invalid source URL.' };
  }
}

/**
 * Strict schema validation & mass-assignment shield for saved work sessions.
 * Never accepts caller-supplied `id`, `userId`, `user_id`, `role`, or `createdAt`.
 */
export function validateWorkSessionInput(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid work session payload.' };
  }
  const out = {};

  if (!partial || Object.prototype.hasOwnProperty.call(body, 'title')) {
    const title = String(body.title ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 140);
    if (!title) return { ok: false, error: 'Title is required (1–140 characters).' };
    out.title = title;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'videoId')) {
    const vid = body.videoId === null || body.videoId === '' ? null : String(body.videoId).trim();
    if (vid !== null && !YOUTUBE_VIDEO_ID_RE.test(vid)) {
      return { ok: false, error: 'videoId must be a valid 11-character YouTube ID.' };
    }
    out.videoId = vid;
  } else if (!partial) {
    out.videoId = null;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'sourceUrl')) {
    const check = validateYouTubeSourceUrl(body.sourceUrl);
    if (!check.ok) return check;
    out.sourceUrl = check.value;
  } else if (!partial) {
    out.sourceUrl = null;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'sourceLanguage')) {
    const sl = String(body.sourceLanguage || '').trim();
    if (!ALLOWED_SOURCES.has(sl)) return { ok: false, error: 'Unsupported sourceLanguage.' };
    out.sourceLanguage = sl;
  } else if (!partial) {
    out.sourceLanguage = 'ar';
  }

  if (Object.prototype.hasOwnProperty.call(body, 'targetLanguage')) {
    const tl = String(body.targetLanguage || '').trim();
    if (!ALLOWED_TARGETS.has(tl)) return { ok: false, error: 'Unsupported targetLanguage.' };
    out.targetLanguage = tl;
  } else if (!partial) {
    out.targetLanguage = 'en';
  }

  if (Object.prototype.hasOwnProperty.call(body, 'translationMode')) {
    const mode = String(body.translationMode || '').trim();
    if (!ALLOWED_MODES.has(mode)) return { ok: false, error: 'Unsupported translationMode.' };
    out.translationMode = mode;
  } else if (!partial) {
    out.translationMode = 'direct-live';
  }

  if (Object.prototype.hasOwnProperty.call(body, 'voiceId')) {
    const voice = String(body.voiceId || '').trim();
    if (!ALLOWED_MALE_VOICES.has(voice)) return { ok: false, error: 'Unsupported or non-male voiceId.' };
    out.voiceId = voice;
  } else if (!partial) {
    out.voiceId = 'auto';
  }

  if (Object.prototype.hasOwnProperty.call(body, 'activeBookId')) {
    const book = body.activeBookId === null || body.activeBookId === '' ? null : String(body.activeBookId).trim().slice(0, 80);
    if (book !== null && !/^[a-zA-Z0-9_-]+$/.test(book)) {
      return { ok: false, error: 'Invalid activeBookId.' };
    }
    out.activeBookId = book;
  } else if (!partial) {
    out.activeBookId = null;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'speed')) {
    const spd = Number(body.speed);
    if (!Number.isFinite(spd) || spd < 0.75 || spd > 1.35) {
      return { ok: false, error: 'speed must be between 0.75 and 1.35.' };
    }
    out.speed = Number(spd.toFixed(2));
  } else if (!partial) {
    out.speed = 1.0;
  }

  if (partial && Object.keys(out).length === 0) {
    return { ok: false, error: 'No valid updatable fields provided.' };
  }
  return { ok: true, value: out };
}

export function formatPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    role: row.role,
    displayName: row.display_name || (row.role === 'google' ? 'DarsVoice User' : 'Guest'),
    email: row.role === 'google' ? row.email : null,
    avatarUrl: row.role === 'google' ? sanitizeHttpsAvatarUrl(row.avatar_url) : null,
    createdAtMs: Number(row.created_at_ms || 0),
  };
}

export function formatWorkSession(row) {
  return {
    id: row.id,
    title: row.title,
    videoId: row.video_id || null,
    sourceUrl: row.source_url || null,
    sourceLanguage: row.source_language,
    targetLanguage: row.target_language,
    translationMode: row.translation_mode,
    voiceId: row.voice_id,
    activeBookId: row.active_book_id || null,
    speed: Number(row.speed || 1.0),
    createdAtMs: Number(row.created_at_ms || 0),
    updatedAtMs: Number(row.updated_at_ms || 0),
  };
}
