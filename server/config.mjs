import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Minimal, dependency-free .env file loader.
 * Existing process.env values take precedence and values are never logged.
 */
export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
}

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseRatio(raw, fallback) {
  const n = Number.parseFloat(raw ?? '');
  return Number.isFinite(n) && n > 0.1 && n <= 1.0 ? n : fallback;
}

export function loadConfig(envPath) {
  loadDotEnv(envPath);
  const host = process.env.HOST || '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 3000);
  const defaultRedirect = `http://${host}:${port}/api/auth/google/callback`;
  const googleRedirectUri = (process.env.GOOGLE_REDIRECT_URI || defaultRedirect).trim();
  const extraRedirects = String(process.env.ALLOWED_REDIRECT_URIS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedRedirectUris = [...new Set([googleRedirectUri, defaultRedirect, ...extraRedirects])];

  return {
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    dataDir: path.join(ROOT_DIR, 'data'),
    host,
    port,
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    translateModel: (process.env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate').trim(),
    apiVersion: 'v1beta',
    maxConcurrentSessions: parsePositiveInt(process.env.MAX_CONCURRENT_SESSIONS, 1),
    freeTierTpmLimit: parsePositiveInt(process.env.FREE_TIER_TPM_LIMIT, 20000),
    tpmSafetyRatio: parseRatio(process.env.TPM_SAFETY_RATIO, 0.85),
    dailySessionLimit: parsePositiveInt(process.env.DAILY_SESSION_LIMIT, 40),
    dailyMinutesLimit: parsePositiveInt(process.env.DAILY_MINUTES_LIMIT, 180),
    ephemeralTokenTtlMinutes: Math.min(
      parsePositiveInt(process.env.EPHEMERAL_TOKEN_TTL_MINUTES, 30),
      60
    ),
    // v2.5 Optional Google OIDC & Per-User Quota Config (zero secrets committed!)
    googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    googleRedirectUri,
    allowedRedirectUris,
    sessionSecret: (process.env.SESSION_SECRET || '').trim(),
    ipHashSalt: (process.env.IP_HASH_SALT || 'dv-local-salt').trim(),
    accountQuotaLimits: {
      guestDailySessionLimit: parsePositiveInt(process.env.GUEST_DAILY_SESSION_LIMIT, 8),
      guestDailyMinutesLimit: parsePositiveInt(process.env.GUEST_DAILY_MINUTES_LIMIT, 30),
      guestDailyChunksLimit: parsePositiveInt(process.env.GUEST_DAILY_CHUNKS_LIMIT, 80),
      guestMaxConcurrentSessions: parsePositiveInt(process.env.GUEST_MAX_CONCURRENT_SESSIONS, 1),
      authDailySessionLimit: parsePositiveInt(process.env.AUTH_DAILY_SESSION_LIMIT, 25),
      authDailyMinutesLimit: parsePositiveInt(process.env.AUTH_DAILY_MINUTES_LIMIT, 120),
      authDailyChunksLimit: parsePositiveInt(process.env.AUTH_DAILY_CHUNKS_LIMIT, 240),
      authMaxConcurrentSessions: parsePositiveInt(process.env.AUTH_MAX_CONCURRENT_SESSIONS, 2),
    },
  };
}
