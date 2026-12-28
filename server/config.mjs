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
  return {
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    dataDir: path.join(ROOT_DIR, 'data'),
    host: process.env.HOST || '127.0.0.1',
    port: parsePositiveInt(process.env.PORT, 3000),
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
  };
}
