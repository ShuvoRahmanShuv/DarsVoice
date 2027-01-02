import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { FreeTierQuotaGuard } from './quota.mjs';
import { mintEphemeralTranslateToken } from './token-service.mjs';
import { SUPPORTED_SOURCES, SUPPORTED_TARGETS, SUPPORTED_VOICES, isValidSourceLanguage, isValidTargetLanguage, isValidVoiceId } from './prompts.mjs';
import { IslamicKBRetriever } from './kb-retriever.mjs';
import { evaluateSegmentSafety } from './safety-gate.mjs';
import { LocalTtsService } from './local-tts-service.mjs';
import { runModularChunkTranslation, GEMINI_STUDIO_MALE_VOICES, synthesizeGeminiStudioMaleWav } from './modular-service.mjs';
import { LocalAccountStore } from './account-store.mjs';
import {
  GOOGLE_TOKEN_ENDPOINT,
  SESSION_COOKIE_NAME,
  buildGoogleAuthorizeUrl,
  formatPublicUser,
  isAllowedRedirectUri,
  parseCookies,
  sanitizeReturnTo,
  serializeSessionCookie,
  sha256Hex,
  validateWorkSessionInput,
  verifyGoogleIdToken,
} from '../worker/src/auth-crypto.mjs';
import {
  GOOGLE_BOOKMARK_LIMIT,
  GOOGLE_TRANSCRIPT_LIMIT,
  GUEST_BOOKMARK_LIMIT,
  GUEST_TRANSCRIPT_LIMIT,
  GUEST_TRANSCRIPT_RETENTION_DAYS,
  MAX_TRANSCRIPT_BODY_BYTES,
  generateSrtFromTranscript,
  isValidLearningId,
  parseBookmarkQuery,
  parseHistoryQuery,
  validateBookmarkInput,
  validateTranscriptInput,
} from '../worker/src/learning-core.mjs';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
});

const DEFAULT_MAX_BODY_BYTES = 16 * 1024;
const MODULAR_AUDIO_MAX_BODY_BYTES = 2 * 1024 * 1024; // ~30s of base64 16 kHz PCM

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body');
    err.statusCode = 400;
    throw err;
  }
}

function isAllowedSameOrigin(req, expectedPort) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://') || origin.startsWith('extension://')) {
    return true;
  }
  try {
    const u = new URL(origin);
    const isLocalHost = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    const portMatches = String(u.port || (u.protocol === 'https:' ? '443' : '80')) === String(expectedPort);
    return isLocalHost && portMatches;
  } catch {
    return false;
  }
}

function loadRecentSessions(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveRecentSession(filePath, entry) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = loadRecentSessions(filePath);
  const cleaned = {
    id: String(entry.id || crypto.randomBytes(6).toString('hex')),
    videoId: String(entry.videoId || '').slice(0, 32),
    url: String(entry.url || '').slice(0, 240),
    title: String(entry.title || 'Islamic Lecture').slice(0, 140),
    channel: String(entry.channel || '').slice(0, 80),
    targetLanguage: entry.targetLanguage === 'bn' ? 'bn' : 'en',
    voiceId: String(entry.voiceId || 'auto').slice(0, 60),
    sourceBookTitle: entry.sourceBookTitle ? String(entry.sourceBookTitle).slice(0, 120) : null,
    durationSec: Math.max(0, Math.round(Number(entry.durationSec) || 0)),
    timestamp: new Date().toISOString(),
  };
  const deduped = [cleaned, ...existing.filter((x) => x.videoId !== cleaned.videoId || !cleaned.videoId)].slice(0, 10);
  fs.writeFileSync(filePath, JSON.stringify(deduped, null, 2), 'utf8');
  return deduped;
}

/**
 * In-memory safe pipeline diagnostics ring buffer (never stores API keys or auth tokens).
 */
class DiagnosticsBuffer {
  constructor(limit = 80) {
    this.limit = limit;
    this.events = [];
    this.counters = {
      tokensMinted: 0,
      modularChunksProcessed: 0,
      modularChunksSilentSkipped: 0,
      modularAudioBytesOut: 0,
      errors: 0,
      reconnects: 0,
      lastEventAt: null,
      lastErrorMessage: null,
    };
  }

  record(type, detail = '', meta = null) {
    const safeType = String(type || 'event').slice(0, 48);
    const safeDetail = String(detail || '').slice(0, 260);
    const safeMeta = meta && typeof meta === 'object' ? { ...meta } : null;
    if (safeMeta) {
      for (const secretKey of [
        'apiKey', 'token', 'wsUrl', 'audioBase64', 'pcm16kBase64',
        'cookie', 'authorization', 'id_token', 'idToken', 'access_token', 'accessToken',
        'refresh_token', 'refreshToken', 'code', 'code_verifier', 'codeVerifier',
        'state', 'nonce', 'client_secret', 'clientSecret',
      ]) {
        delete safeMeta[secretKey];
      }
    }
    const entry = { ts: new Date().toISOString(), type: safeType, detail: safeDetail, meta: safeMeta };
    this.events.push(entry);
    if (this.events.length > this.limit) this.events.shift();
    this.counters.lastEventAt = entry.ts;
    if (safeType === 'token_minted') this.counters.tokensMinted += 1;
    if (safeType === 'error' || safeType === 'modular_error') {
      this.counters.errors += 1;
      this.counters.lastErrorMessage = safeDetail;
    }
    if (safeType === 'reconnect' || safeType === 'go_away_reconnect') this.counters.reconnects += 1;
    return entry;
  }

  snapshot() {
    return {
      counters: { ...this.counters },
      events: this.events.slice(-40),
    };
  }
}

export function createDarsVoiceServer({
  config = loadConfig(),
  quotaGuard = new FreeTierQuotaGuard(config),
  mintTokenImpl = mintEphemeralTranslateToken,
  ttsService = new LocalTtsService(config.rootDir),
  modularTranslateImpl = runModularChunkTranslation,
  accountStore = new LocalAccountStore({
    dbPath: path.join(config.dataDir, 'darsvoice.sqlite'),
    migrationsDir: path.join(config.rootDir, 'worker', 'migrations'),
  }),
  oauthTokenFetcher = fetch,
  jwksFetcher = null,
} = {}) {
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  let boundPort = config.port;
  const recentSessionsPath = path.join(config.dataDir, 'recent-sessions.json');
  const kbDir = path.join(config.rootDir, 'knowledge-base');
  const kbRetriever = fs.existsSync(path.join(kbDir, 'books.json')) ? new IslamicKBRetriever(kbDir) : null;
  const diagnostics = new DiagnosticsBuffer(100);
  const accountQuotaLimits = config.accountQuotaLimits || {
    guestDailySessionLimit: 8,
    guestDailyMinutesLimit: 30,
    guestDailyChunksLimit: 80,
    guestMaxConcurrentSessions: 1,
    authDailySessionLimit: 25,
    authDailyMinutesLimit: 120,
    authDailyChunksLimit: 240,
    authMaxConcurrentSessions: 2,
  };
  const googleAuthConfigured = () => Boolean(config.googleClientId && config.googleClientSecret && config.googleRedirectUri);

  async function computeClientIpHash(req) {
    const remoteIp = req.socket?.remoteAddress || '127.0.0.1';
    return sha256Hex(`${config.ipHashSalt || 'dv-local-salt'}:${remoteIp}`);
  }

  function isHttpsReq(req) {
    return req.socket?.encrypted === true || req.headers['x-forwarded-proto'] === 'https';
  }

  function buildAuthPayload(resolved) {
    const user = resolved?.user || null;
    return {
      authenticated: Boolean(user && user.role === 'google'),
      mode: user ? user.role : 'guest',
      googleAuthConfigured: googleAuthConfigured(),
      user,
    };
  }

  function redirectWithCookie(res, location, setCookieHeader = null) {
    const headers = {
      Location: location,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (setCookieHeader) headers['Set-Cookie'] = setCookieHeader;
    res.writeHead(302, headers);
    res.end();
  }

  function serveStatic(req, res, reqPathname) {
    const cleanPath = reqPathname.replace(/\/+$/, '') || '/';
    let relPath;
    if (cleanPath === '/') {
      relPath = 'index.html';
    } else if (cleanPath === '/dars-room' || cleanPath === '/dars-room.html') {
      relPath = 'dars-room.html';
    } else if (cleanPath === '/privacy' || cleanPath === '/privacy.html') {
      relPath = 'privacy.html';
    } else if (cleanPath === '/tutorials' || cleanPath === '/tutorials.html') {
      relPath = 'tutorials.html';
    } else if (cleanPath === '/help' || cleanPath === '/help.html') {
      relPath = 'help.html';
    } else if (cleanPath === '/player' || cleanPath === '/player.html') {
      relPath = 'player.html';
    } else {
      relPath = reqPathname.replace(/^\/+/, '');
    }

    const resolved = path.resolve(config.publicDir, relPath);
    if (!resolved.startsWith(config.publicDir)) {
      sendJson(res, 403, { error: 'Forbidden path' });
      return;
    }

    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const stat = fs.statSync(resolved);
    const totalSize = stat.size;

    const headers = {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': ext === '.wav' || ext === '.mp3' || ext === '.mp4' || ext === '.webm' ? 'public, max-age=3600' : 'no-cache',
      'Accept-Ranges': 'bytes',
    };
    if (ext === '.html') {
      headers['Content-Security-Policy'] = [
        "default-src 'self'",
        "script-src 'self' https://www.youtube.com https://s.ytimg.com",
        "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
        "connect-src 'self' wss://generativelanguage.googleapis.com https://api.github.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: https://i.ytimg.com https://i9.ytimg.com https://yt3.ggpht.com https://*.googleusercontent.com",
        "media-src 'self' blob: data:",
        "worker-src 'self'",
      ].join('; ');
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
      const start = startStr ? Number.parseInt(startStr, 10) : 0;
      const end = endStr ? Math.min(Number.parseInt(endStr, 10), totalSize - 1) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        res.end();
        return;
      }
      const chunkLen = end - start + 1;
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': String(chunkLen),
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    headers['Content-Length'] = String(totalSize);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  }

  function buildDemoCatalog() {
    const checkAudio = (relUrl) => {
      const fp = path.join(config.publicDir, relUrl.replace(/^\/+/, ''));
      return fs.existsSync(fp) && fs.statSync(fp).size > 44 ? relUrl : null;
    };
    const enTracks = [
      {
        id: 'demo_en_kokoro',
        label: 'English Male — George (Kokoro-82M, Apache-2.0)',
        engine: 'Kokoro-82M ONNX (Local CPU)',
        gender: 'male',
        license: 'Apache-2.0',
        mode: 'Prerecorded Verified Demonstration',
        url: checkAudio('/demo/demo_en_kokoro_george.wav') || checkAudio('/demo/voices/kokoro_en_george.wav'),
        limitation: 'Prerecorded sample rendered via local Kokoro-82M ONNX (~0.9x CPU RTF). Not live inference.',
      },
      {
        id: 'demo_en_libra',
        label: 'English Male — Bob Documentary (Libra-TTS, Apache-2.0)',
        engine: 'Ekam/Libra-TTS (Documentary Style)',
        gender: 'male',
        license: 'Apache-2.0',
        mode: 'Prerecorded Verified Demonstration',
        url: checkAudio('/demo/voices/libra_en_bob.wav'),
        limitation: 'Prerecorded excerpt; requires GPU (2.4 GB VRAM) for real-time live synthesis.',
      },
    ].filter((t) => Boolean(t.url));

    const bnTracks = [
      {
        id: 'demo_bn_libra',
        label: 'বাংলা পুরুষ — ওমর প্রাকৃতিক কণ্ঠ (Libra-TTS, Apache-2.0)',
        engine: 'Ekam/Libra-TTS (Calm Bangla Male)',
        gender: 'male',
        license: 'Apache-2.0',
        mode: 'Prerecorded Verified Demonstration',
        url: checkAudio('/demo/demo_bn_libra_omar.wav') || checkAudio('/demo/voices/libra_bn_omar.wav'),
        limitation: 'Prerecorded Bangla male studio narration; requires GPU (2.4 GB VRAM) for live real-time speed.',
      },
      {
        id: 'demo_bn_piper',
        label: 'বাংলা পুরুষ — বর্ণনাকারী ১ দ্রুত সিপিইউ (Piper bn_BD)',
        engine: 'Piper bn_BD-google-medium (0.10x CPU RTF)',
        gender: 'male',
        license: 'MIT + CC BY-SA 4.0 & CMU',
        mode: 'Prerecorded Verified Demonstration',
        url: checkAudio('/demo/demo_bn_piper_spk0.wav') || checkAudio('/demo/voices/piper_bn_spk0.wav'),
        limitation: 'Ultra-fast local CPU male fallback (10x real-time); brisker cadence than Libra-TTS.',
      },
    ].filter((t) => Boolean(t.url));

    return {
      id: 'tawheed_salaf_demo',
      title: 'Classical Arabic Lecture Demonstration — Tawheed, Shirk & the Salaf',
      provenance: 'Locally generated redistributable classical Arabic educational sample (zero third-party copyright restrictions).',
      recordingType: 'Prerecorded Verified Demo (male narrators only)',
      arabicText:
        'الحمد لله رب العالمين، والصلاة والسلام على نبينا محمد وعلى آله وصحبه أجمعين. أما بعد: فإن أعظم ما أمر الله به هو التوحيد، وهو إفراد الله تعالى بالعبادة. قال الله تعالى في كتابه الكريم: ﴿وَمَا خَلَقْتُ الْجِنَّ وَالْإِنْسَ إِلَّا لِيَعْبُدُونِ﴾. وأعظم ما نهى الله عنه هو الشرك، وهو دعوة غيره معه. وقد بيّن ذلك أهل العلم من السلف الصالح، ومنهم الإمام البخاري، والإمام أحمد بن حنبل، وشيخ الإسلام ابن تيمية رحمهم الله.',
      englishText:
        'All praise is due to Allah, Lord of the worlds, and may peace and blessings be upon our Prophet Muhammad, his family, and all of his companions. To proceed: The greatest thing Allah has commanded is Tawheed, which is singling out Allah Almighty in worship. Allah Almighty says in His Noble Book: And I did not create the jinn and mankind except to worship Me. And the greatest thing Allah has forbidden is Shirk, which is calling upon others alongside Him. This has been explained clearly by the people of knowledge from the righteous Salaf, among them Imam al-Bukhari, Imam Ahmad ibn Hanbal, and Shaykh al-Islam Ibn Taymiyyah, may Allah have mercy on them.',
      bengaliText:
        'সকল প্রশংসা জগতসমূহের প্রতিপালক আল্লাহর জন্য, এবং শান্তি ও বরকত বর্ষিত হোক আমাদের নবী মুহাম্মদ সাল্লাল্লাহু আলাইহি ওয়াসাল্লাম, তাঁর পরিবারবর্গ এবং তাঁর সকল সাহাবীর ওপর। অতঃপর, আল্লাহ যে সবচেয়ে মহান বিষয়ের আদেশ দিয়েছেন তা হলো তাওহীদ, আর তা হলো একমাত্র আল্লাহ তা\'আলার জন্য ইবাদতকে একনিষ্ঠ করা। আল্লাহ তা\'আলা তাঁর মহাগ্রন্থে বলেছেন: আর আমি জিন ও মানুষকে কেবল আমার ইবাদত করার জন্যই সৃষ্টি করেছি। আর আল্লাহ যা থেকে সবচেয়ে বেশি নিষেধ করেছেন তা হলো শিরক, আর তা হলো তাঁর সাথে অন্য কাউকে ডাকা। সালাফে সালিহীনের আলেমগণ এটি স্পষ্টভাবে ব্যাখ্যা করেছেন, তাঁদের মধ্যে রয়েছেন ইমাম বুখারী, ইমাম আহমাদ ইবনু হাম্বল এবং শাইখুল ইসলাম ইবনু তাইমিয়্যাহ, আল্লাহ তাঁদের প্রতি রহম করুন।',
      originalAudioUrl: checkAudio('/demo/demo_arabic_tawheed.wav'),
      englishTracks: enTracks,
      bengaliTracks: bnTracks,
      liveTestSupported: Boolean(config.geminiApiKey),
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = parsedUrl.pathname;

      if (pathname.startsWith('/api/')) {
        if (!isAllowedSameOrigin(req, boundPort)) {
          sendJson(res, 403, { error: 'Cross-origin request blocked by DarsVoice local security policy.' });
          return;
        }
        const origin = req.headers.origin || '';
        const extCors =
          origin.startsWith('chrome-extension://') || origin.startsWith('extension://')
            ? {
                'Access-Control-Allow-Origin': origin,
                'Access-Control-Allow-Credentials': 'true',
                'Access-Control-Allow-Headers': 'Content-Type, x-darsvoice-csrf, x-user-gemini-key, x-idempotency-key',
                'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
              }
            : {};

        if (req.method === 'OPTIONS') {
          res.writeHead(204, extCors);
          res.end();
          return;
        }

        const cookies = parseCookies(req.headers.cookie);
        const rawSessionToken = cookies[SESSION_COOKIE_NAME] || '';
        const resolvedAuth = await accountStore.resolveSession(rawSessionToken);
        const ipHash = await computeClientIpHash(req);
        const authPayload = buildAuthPayload(resolvedAuth);
        const acctQuota = accountStore.getAccountQuotaStatus({
          user: resolvedAuth?.user || null,
          ipHash,
          limits: accountQuotaLimits,
        });

        // ===== v2.5 Authentication Endpoints =====
        if (req.method === 'GET' && pathname === '/api/auth/me') {
          sendJson(res, 200, { ...authPayload, auth: authPayload, quota: acctQuota }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/auth/google/start') {
          const rl = accountStore.checkIpRateLimit(ipHash, 'auth_start', 20);
          if (!rl.ok) {
            sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many sign-in attempts. Please wait and retry.' }, extCors);
            return;
          }
          if (!googleAuthConfigured()) {
            sendJson(res, 503, {
              code: 'GOOGLE_AUTH_NOT_CONFIGURED',
              error: 'Google Sign-In is not configured on this server (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
            }, extCors);
            return;
          }
          const allowlist = Array.isArray(config.allowedRedirectUris) && config.allowedRedirectUris.length > 0
            ? config.allowedRedirectUris
            : [config.googleRedirectUri];
          if (!isAllowedRedirectUri(config.googleRedirectUri, allowlist)) {
            sendJson(res, 500, { code: 'INVALID_REDIRECT_CONFIG', error: 'Server redirect URI is not allowlisted.' }, extCors);
            return;
          }
          const returnTo = sanitizeReturnTo(parsedUrl.searchParams.get('returnTo'));
          const guestUserId = resolvedAuth?.user?.role === 'guest' ? resolvedAuth.user.id : null;
          const oauth = await accountStore.createOAuthState({
            guestUserId,
            returnTo,
            redirectUri: config.googleRedirectUri,
          });
          const authUrl = buildGoogleAuthorizeUrl({
            clientId: config.googleClientId,
            redirectUri: config.googleRedirectUri,
            state: oauth.state,
            nonce: oauth.nonce,
            codeChallenge: oauth.codeChallenge,
          });
          diagnostics.record('oauth_started', 'Google OIDC PKCE flow initiated');
          redirectWithCookie(res, authUrl);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/auth/google/callback') {
          const rl = accountStore.checkIpRateLimit(ipHash, 'auth_callback', 30);
          if (!rl.ok) {
            redirectWithCookie(res, '/dars-room?auth_error=rate_limited');
            return;
          }
          if (!googleAuthConfigured()) {
            redirectWithCookie(res, '/dars-room?auth_error=not_configured');
            return;
          }
          if (parsedUrl.searchParams.get('error')) {
            redirectWithCookie(res, '/dars-room?auth_error=oauth_denied');
            return;
          }
          const code = parsedUrl.searchParams.get('code') || '';
          const stateParam = parsedUrl.searchParams.get('state') || '';
          const stateRec = await accountStore.consumeOAuthState(stateParam);
          if (!stateRec || !code) {
            redirectWithCookie(res, '/dars-room?auth_error=invalid_state');
            return;
          }
          try {
            const tokRes = await oauthTokenFetcher(GOOGLE_TOKEN_ENDPOINT, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({
                code,
                client_id: config.googleClientId,
                client_secret: config.googleClientSecret,
                redirect_uri: stateRec.redirectUri,
                grant_type: 'authorization_code',
                code_verifier: stateRec.codeVerifier,
              }).toString(),
            });
            const tokData = await tokRes.json().catch(() => null);
            if (!tokRes.ok || !tokData?.id_token) {
              throw new Error('OAuth token exchange failed.');
            }
            const claims = await verifyGoogleIdToken({
              idToken: tokData.id_token,
              expectedClientId: config.googleClientId,
              expectedNonce: stateRec.nonce,
              jwksFetcher,
            });
            const loginRes = await accountStore.completeGoogleLogin({
              claims,
              guestUserId: stateRec.guestUserId,
              oldTokenHash: resolvedAuth?.tokenHash || null,
              ipHash,
            });
            const cookieHdr = serializeSessionCookie(loginRes.rawToken, {
              isHttps: isHttpsReq(req),
              crossSite: false,
              maxAgeSec: 14 * 24 * 3600,
            });
            diagnostics.record('oauth_login_ok', `migrated=${loginRes.migratedSessions}`);
            redirectWithCookie(res, sanitizeReturnTo(stateRec.returnTo), cookieHdr);
          } catch (err) {
            diagnostics.record('oauth_error', err.message || 'OAuth verification failed');
            redirectWithCookie(res, '/dars-room?auth_error=verification_failed');
          }
          return;
        }

        if (req.method === 'GET' && pathname === '/api/bootstrap') {
          sendJson(res, 200, {
            version: '2.6.2',
            csrfToken,
            auth: authPayload,
            learningLimits: {
              guestTranscripts: GUEST_TRANSCRIPT_LIMIT,
              googleTranscripts: GOOGLE_TRANSCRIPT_LIMIT,
              guestBookmarks: GUEST_BOOKMARK_LIMIT,
              googleBookmarks: GOOGLE_BOOKMARK_LIMIT,
              guestRetentionDays: GUEST_TRANSCRIPT_RETENTION_DAYS,
            },
            apiKeyConfigured: Boolean(config.geminiApiKey),
            model: config.translateModel,
            modularBackendReady: Boolean(config.geminiApiKey) && ttsService.isLocalWorkerAvailable(),
            maleOnly: true,
            sources: Object.values(SUPPORTED_SOURCES),
            targets: Object.values(SUPPORTED_TARGETS),
            voices: SUPPORTED_VOICES,
            cloudStudioVoices: GEMINI_STUDIO_MALE_VOICES,
            localTts: ttsService.getCatalog(),
            kbStats: kbRetriever
              ? {
                  books: kbRetriever.books.length,
                  scholars: kbRetriever.scholars.length,
                  glossary: kbRetriever.glossary.length,
                  totalDocuments: kbRetriever.documents.length,
                }
              : null,
            recentSessions: loadRecentSessions(recentSessionsPath),
            quota: { ...quotaGuard.getStatus(), account: acctQuota },
            channels: [
              {
                name: 'Al-Masjid al-Haram',
                arabicName: 'المسجد الحرام',
                handle: '@twjehdm',
                url: 'https://www.youtube.com/@twjehdm',
                streamsUrl: 'https://www.youtube.com/@twjehdm/streams',
              },
              {
                name: 'Al-Masjid an-Nabawi',
                arabicName: 'المسجد النبوي',
                handle: '@wmngovksa',
                url: 'https://www.youtube.com/@wmngovksa',
                streamsUrl: 'https://www.youtube.com/@wmngovksa/streams',
              },
            ],
          }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/demo/catalog') {
          sendJson(res, 200, buildDemoCatalog(), extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/tts/voices') {
          sendJson(res, 200, {
            maleOnly: true,
            liveVoices: SUPPORTED_VOICES,
            cloudStudioVoices: GEMINI_STUDIO_MALE_VOICES,
            ...ttsService.getCatalog(),
          }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/kb/stats') {
          sendJson(res, 200, {
            loaded: Boolean(kbRetriever),
            books: kbRetriever
              ? kbRetriever.books.map((b) => ({
                  id: b.id,
                  domain: b.domain,
                  arabic_title: b.arabic_title,
                  english_title: b.english_title,
                  bengali_title: b.bengali_title,
                  author_arabic: b.author_arabic,
                  author_english: b.author_english,
                }))
              : [],
            counts: kbRetriever
              ? {
                  books: kbRetriever.books.length,
                  scholars: kbRetriever.scholars.length,
                  glossary: kbRetriever.glossary.length,
                  totalDocuments: kbRetriever.documents.length,
                }
              : null,
          }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/sessions/recent') {
          sendJson(res, 200, { sessions: loadRecentSessions(recentSessionsPath) }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/quota') {
          sendJson(res, 200, {
            apiKeyConfigured: Boolean(config.geminiApiKey),
            quota: { ...quotaGuard.getStatus(), account: acctQuota },
          });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/work-sessions') {
          if (!resolvedAuth?.user) {
            sendJson(res, 200, { sessions: [] }, extCors);
            return;
          }
          sendJson(res, 200, { sessions: accountStore.listWorkSessions(resolvedAuth.user.id) }, extCors);
          return;
        }

        // ===== v2.6 Transcript History, Bookmarks & Honest SRT Export (GET) =====
        if (req.method === 'GET' && pathname === '/api/transcripts') {
          const query = parseHistoryQuery(parsedUrl.searchParams);
          if (!resolvedAuth?.user) {
            sendJson(res, 200, {
              transcripts: [],
              total: 0,
              limit: query.limit,
              offset: query.offset,
              hasMore: false,
              limits: { maxTranscripts: GUEST_TRANSCRIPT_LIMIT, retentionDays: GUEST_TRANSCRIPT_RETENTION_DAYS },
            }, extCors);
            return;
          }
          const result = accountStore.listTranscripts(resolvedAuth.user.id, query);
          const role = resolvedAuth.user.role === 'google' ? 'google' : 'guest';
          sendJson(res, 200, {
            ...result,
            limits: {
              maxTranscripts: role === 'google' ? GOOGLE_TRANSCRIPT_LIMIT : GUEST_TRANSCRIPT_LIMIT,
              retentionDays: role === 'google' ? null : GUEST_TRANSCRIPT_RETENTION_DAYS,
            },
          }, extCors);
          return;
        }

        const trSrtMatch = pathname.match(/^\/api\/transcripts\/([A-Za-z0-9_-]{3,80})\/srt$/);
        if (trSrtMatch && req.method === 'GET') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const detail = accountStore.getTranscriptDetail(resolvedAuth.user.id, trSrtMatch[1]);
          if (!detail) {
            sendJson(res, 404, { error: 'Transcript not found.' }, extCors);
            return;
          }
          const langParam = (parsedUrl.searchParams.get('lang') || 'target').toLowerCase();
          const srtOut = generateSrtFromTranscript({
            transcript: detail.transcript,
            segments: detail.segments,
            lang: langParam,
          });
          if (!srtOut.ok) {
            sendJson(res, srtOut.status, { code: srtOut.code, error: srtOut.error }, extCors);
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/x-subrip; charset=utf-8',
            'Content-Disposition': srtOut.contentDisposition,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            ...extCors,
          });
          res.end(srtOut.srt);
          return;
        }

        const trDetailMatch = pathname.match(/^\/api\/transcripts\/([A-Za-z0-9_-]{3,80})$/);
        if (trDetailMatch && req.method === 'GET') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const detail = accountStore.getTranscriptDetail(resolvedAuth.user.id, trDetailMatch[1]);
          if (!detail) {
            sendJson(res, 404, { error: 'Transcript not found.' }, extCors);
            return;
          }
          sendJson(res, 200, detail, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/bookmarks') {
          const query = parseBookmarkQuery(parsedUrl.searchParams);
          if (!resolvedAuth?.user) {
            sendJson(res, 200, {
              bookmarks: [],
              total: 0,
              limit: query.limit,
              offset: query.offset,
              hasMore: false,
              limits: { maxBookmarks: GUEST_BOOKMARK_LIMIT },
            }, extCors);
            return;
          }
          const result = accountStore.listBookmarks(resolvedAuth.user.id, query);
          const role = resolvedAuth.user.role === 'google' ? 'google' : 'guest';
          sendJson(res, 200, {
            ...result,
            limits: { maxBookmarks: role === 'google' ? GOOGLE_BOOKMARK_LIMIT : GUEST_BOOKMARK_LIMIT },
          }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/diagnostics') {
          sendJson(res, 200, {
            ok: true,
            service: 'darsvoice',
            apiKeyConfigured: Boolean(config.geminiApiKey),
            localTtsWorkerAvailable: ttsService.isLocalWorkerAvailable(),
            kbLoaded: Boolean(kbRetriever),
            quota: quotaGuard.getStatus(),
            ...diagnostics.snapshot(),
          }, extCors);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/health') {
          sendJson(res, 200, {
            ok: true,
            service: 'darsvoice',
            tier: 'FREE_TIER_ONLY',
            maleOnly: true,
            apiKeyConfigured: Boolean(config.geminiApiKey),
            modularReady: Boolean(config.geminiApiKey) && ttsService.isLocalWorkerAvailable(),
            model: config.translateModel,
          });
          return;
        }

        if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
          const suppliedCsrf = req.headers['x-darsvoice-csrf'];
          if (suppliedCsrf !== csrfToken) {
            sendJson(res, 403, { error: 'Missing or invalid local session token. Reload the page.' }, extCors);
            return;
          }
        }

        // ===== v2.5 State-Changing Auth, Account & Saved Work Sessions Routes =====
        if (req.method === 'POST' && pathname === '/api/auth/guest') {
          if (resolvedAuth?.user) {
            sendJson(res, 200, { auth: authPayload, quota: acctQuota }, extCors);
            return;
          }
          const rl = accountStore.checkIpRateLimit(ipHash, 'guest_provision', 30);
          if (!rl.ok) {
            sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many guest sessions created this hour.' }, extCors);
            return;
          }
          const created = await accountStore.createGuestSession({ ipHash });
          const cookieHdr = serializeSessionCookie(created.rawToken, {
            isHttps: isHttpsReq(req),
            crossSite: false,
            maxAgeSec: 30 * 24 * 3600,
          });
          const gAuth = { authenticated: false, mode: 'guest', googleAuthConfigured: googleAuthConfigured(), user: created.user };
          const gQuota = accountStore.getAccountQuotaStatus({ user: created.user, ipHash, limits: accountQuotaLimits });
          sendJson(res, 200, { auth: gAuth, quota: gQuota }, { ...extCors, 'Set-Cookie': cookieHdr });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/auth/logout') {
          if (rawSessionToken) {
            await accountStore.revokeSession(rawSessionToken);
          }
          const clearHdr = serializeSessionCookie('', { isHttps: isHttpsReq(req), crossSite: false, clear: true });
          diagnostics.record('auth_logout', 'Session revoked');
          sendJson(res, 200, { ok: true }, { ...extCors, 'Set-Cookie': clearHdr });
          return;
        }

        if (req.method === 'DELETE' && pathname === '/api/account') {
          if (!resolvedAuth?.user || resolvedAuth.user.role !== 'google') {
            sendJson(res, 401, { error: 'Google sign-in required to delete an account.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          if (body.confirm !== 'DELETE') {
            sendJson(res, 400, { error: 'Confirmation required: send {"confirm":"DELETE"}.' }, extCors);
            return;
          }
          const del = await accountStore.deleteGoogleAccount(resolvedAuth.user.id);
          if (!del.ok) {
            sendJson(res, 404, { error: 'Account not found.' }, extCors);
            return;
          }
          const clearHdr = serializeSessionCookie('', { isHttps: isHttpsReq(req), crossSite: false, clear: true });
          diagnostics.record('account_deleted', 'Google account and saved sessions deleted');
          sendJson(res, 200, { ok: true, deleted: true }, { ...extCors, 'Set-Cookie': clearHdr });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/work-sessions') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          const check = validateWorkSessionInput(body, { partial: false });
          if (!check.ok) {
            sendJson(res, 400, { error: check.error }, extCors);
            return;
          }
          const created = accountStore.createWorkSession(resolvedAuth.user.id, check.value);
          if (!created.ok) {
            sendJson(res, 429, { code: created.code, error: created.error }, extCors);
            return;
          }
          sendJson(res, 201, { session: created.session }, extCors);
          return;
        }

        const wsMatch = pathname.match(/^\/api\/work-sessions\/([A-Za-z0-9_-]{3,80})$/);
        if (wsMatch && req.method === 'PATCH') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          const check = validateWorkSessionInput(body, { partial: true });
          if (!check.ok) {
            sendJson(res, 400, { error: check.error }, extCors);
            return;
          }
          const updated = accountStore.updateWorkSession(resolvedAuth.user.id, wsMatch[1], check.value);
          if (!updated) {
            sendJson(res, 404, { error: 'Work session not found.' }, extCors);
            return;
          }
          sendJson(res, 200, { session: updated }, extCors);
          return;
        }

        if (wsMatch && req.method === 'DELETE') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const removed = accountStore.deleteWorkSession(resolvedAuth.user.id, wsMatch[1]);
          if (!removed) {
            sendJson(res, 404, { error: 'Work session not found.' }, extCors);
            return;
          }
          sendJson(res, 200, { ok: true, deleted: true }, extCors);
          return;
        }

        // ===== v2.6 Transcript History & Bookmarks Mutations =====
        if (req.method === 'POST' && pathname === '/api/transcripts') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const rl = accountStore.checkIpRateLimit(ipHash, 'learning_write', 120);
          if (!rl.ok) {
            sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many save requests this hour.' }, extCors);
            return;
          }
          const body = await readJsonBody(req, MAX_TRANSCRIPT_BODY_BYTES);
          const check = validateTranscriptInput(body);
          if (!check.ok) {
            sendJson(res, 400, { error: check.error }, extCors);
            return;
          }
          const created = accountStore.createTranscript(resolvedAuth.user.id, resolvedAuth.user.role, check.value);
          if (!created.ok) {
            sendJson(res, 429, { code: created.code, error: created.error }, extCors);
            return;
          }
          sendJson(res, 201, { transcript: created.transcript, segments: created.segments }, extCors);
          return;
        }

        if (req.method === 'DELETE' && pathname === '/api/transcripts') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          if (body.confirm !== 'DELETE_ALL_HISTORY') {
            sendJson(res, 400, { error: 'Confirmation required: send {"confirm":"DELETE_ALL_HISTORY"}.' }, extCors);
            return;
          }
          const out = accountStore.deleteAllTranscripts(resolvedAuth.user.id);
          sendJson(res, 200, { ok: true, ...out }, extCors);
          return;
        }

        if (trDetailMatch && req.method === 'DELETE') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          if (!isValidLearningId(trDetailMatch[1])) {
            sendJson(res, 400, { error: 'Invalid transcript ID.' }, extCors);
            return;
          }
          const out = accountStore.deleteTranscript(resolvedAuth.user.id, trDetailMatch[1]);
          if (!out.ok) {
            sendJson(res, 404, { error: 'Transcript not found.' }, extCors);
            return;
          }
          sendJson(res, 200, { ok: true, deleted: true, deletedBookmarks: out.deletedBookmarks }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/bookmarks') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const rl = accountStore.checkIpRateLimit(ipHash, 'learning_write', 120);
          if (!rl.ok) {
            sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many bookmark requests this hour.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          const check = validateBookmarkInput(body, { partial: false });
          if (!check.ok) {
            sendJson(res, 400, { error: check.error }, extCors);
            return;
          }
          const created = accountStore.createBookmark(resolvedAuth.user.id, resolvedAuth.user.role, check.value);
          if (!created.ok) {
            const st = created.code === 'BOOKMARK_LIMIT' ? 429 : created.code === 'TRANSCRIPT_NOT_FOUND' ? 404 : 400;
            sendJson(res, st, { code: created.code, error: created.error }, extCors);
            return;
          }
          sendJson(res, 201, { bookmark: created.bookmark }, extCors);
          return;
        }

        const bmMatch = pathname.match(/^\/api\/bookmarks\/([A-Za-z0-9_-]{3,80})$/);
        if (bmMatch && req.method === 'PATCH') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const body = await readJsonBody(req);
          const check = validateBookmarkInput(body, { partial: true });
          if (!check.ok) {
            sendJson(res, 400, { error: check.error }, extCors);
            return;
          }
          const updated = accountStore.updateBookmark(resolvedAuth.user.id, bmMatch[1], check.value);
          if (!updated) {
            sendJson(res, 404, { error: 'Bookmark not found.' }, extCors);
            return;
          }
          sendJson(res, 200, { bookmark: updated }, extCors);
          return;
        }

        if (bmMatch && req.method === 'DELETE') {
          if (!resolvedAuth?.user) {
            sendJson(res, 401, { error: 'Active guest or Google session required.' }, extCors);
            return;
          }
          const removed = accountStore.deleteBookmark(resolvedAuth.user.id, bmMatch[1]);
          if (!removed) {
            sendJson(res, 404, { error: 'Bookmark not found.' }, extCors);
            return;
          }
          sendJson(res, 200, { ok: true, deleted: true }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/diagnostics/event') {
          const body = await readJsonBody(req);
          const entry = diagnostics.record(body.type, body.detail, body.meta);
          sendJson(res, 200, { ok: true, entry }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/modular/translate-chunk') {
          const body = await readJsonBody(req, MODULAR_AUDIO_MAX_BODY_BYTES);
          const targetLanguage = body.targetLanguage === 'bn' ? 'bn' : 'en';
          const sourceLanguage = isValidSourceLanguage(body.sourceLanguage) ? body.sourceLanguage : 'ar';
          const quotaCheck = quotaGuard.checkCanStartSession();
          // Allow chunk calls during an active session; only block on upstream cooldown or daily caps
          if (!quotaCheck.allowed && quotaCheck.code !== 'MAX_CONCURRENT_SESSIONS') {
            sendJson(res, 429, {
              code: quotaCheck.code,
              error: quotaCheck.message,
              quota: quotaGuard.getStatus(),
            }, extCors);
            return;
          }

          const userKey = String(req.headers['x-user-gemini-key'] || '').trim();
          const idemKey = String(req.headers['x-idempotency-key'] || '').trim();
          if (!userKey) {
            const chunkCheck = accountStore.consumeModularChunk({
              user: resolvedAuth?.user || null,
              ipHash,
              limits: accountQuotaLimits,
              idempotencyKey: idemKey,
            });
            if (!chunkCheck.ok) {
              sendJson(res, 429, {
                code: chunkCheck.code,
                error: chunkCheck.error,
                quota: { ...quotaGuard.getStatus(), account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) },
              }, extCors);
              return;
            }
          }

          diagnostics.record('modular_chunk_received', `Source=${sourceLanguage} -> Target=${targetLanguage}, voice=${body.voiceId || 'default'}`);
          try {
            const result = await modularTranslateImpl({
              pcm16kBase64: body.pcm16kBase64,
              sourceLanguage,
              targetLanguage,
              voiceId: body.voiceId,
              speed: body.speed,
              style: body.style,
              activeBookId: body.activeBookId || null,
              lectureTitle: body.lectureTitle || '',
              rollingArabicContext: body.rollingArabicContext || [],
              rollingSourceContext: body.rollingSourceContext || [],
              rollingTargetContext: body.rollingTargetContext || [],
              sessionGlossary: body.sessionGlossary || [],
              forceTwoPass: Boolean(body.forceTwoPass),
              userGeminiApiKey: userKey,
              config,
              kbRetriever,
              ttsService,
            });
            if (result.skippedSilent) {
              diagnostics.counters.modularChunksSilentSkipped += 1;
              diagnostics.record('modular_chunk_skipped', result.reason || 'Silent chunk');
            } else {
              diagnostics.counters.modularChunksProcessed += 1;
              diagnostics.counters.modularAudioBytesOut += result.audioBytes || 0;
              diagnostics.record(
                result.blocked ? 'modular_safety_hold' : 'modular_chunk_ok',
                result.blocked
                  ? `Safety Gate held segment (${result.safety?.status})`
                  : `${result.audioBytes} bytes WAV via ${result.engine?.ttsEngine}/${result.engine?.voiceId} (${result.timings?.totalMs} ms)`
              );
            }
            sendJson(res, 200, result, extCors);
          } catch (err) {
            diagnostics.record('modular_error', err.message || 'Modular translation failed');
            if (err.code === 'RESOURCE_EXHAUSTED' || err.statusCode === 429) {
              quotaGuard.recordUpstreamRateLimit(err.message, 60);
            }
            sendJson(res, err.statusCode || 502, {
              code: err.code || 'MODULAR_PIPELINE_ERROR',
              error: err.message || 'Modular translation pipeline failed.',
            }, extCors);
          }
          return;
        }

        if (req.method === 'POST' && pathname === '/api/kb/inspect') {
          const body = await readJsonBody(req);
          const sourceText = String(body.sourceText || body.arabic || '').slice(0, 2000);
          const sourceLanguage = isValidSourceLanguage(body.sourceLanguage) ? body.sourceLanguage : 'ar';
          const translation = String(body.translation || '').slice(0, 3000);
          const targetLanguage = body.targetLanguage === 'bn' ? 'bn' : 'en';
          const lectureTitle = String(body.lectureTitle || '').slice(0, 300);
          const activeBookId = body.activeBookId ? String(body.activeBookId) : null;

          let sourceBookInfo = { identified: false, book: null };
          if (kbRetriever) {
            if (activeBookId) {
              const found = kbRetriever.books.find((b) => b.id === activeBookId);
              if (found) sourceBookInfo = { identified: true, book: found };
            } else {
              sourceBookInfo = kbRetriever.identifySourceBook(`${lectureTitle} ${sourceText}`);
            }
          }

          const rawHits = kbRetriever
            ? (sourceLanguage !== 'ar' && typeof kbRetriever.retrieveMultilingual === 'function'
                ? kbRetriever.retrieveMultilingual(sourceText, { sourceLanguage, targetLanguage, topK: 8, activeBookId: sourceBookInfo.book?.id || null })
                : kbRetriever.retrieve(sourceText, 8, { activeBookId: sourceBookInfo.book?.id || null }))
            : [];
          const hits = rawHits.map((h) => ({
            kind: h.kind,
            id: h.id,
            score: h.score,
            arabic: h.entry.arabic || h.entry.ar || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
            english: h.entry.english || h.entry.en || h.entry.english_title || '',
            bengali: h.entry.bengali || h.entry.bn || h.entry.bengali_title || '',
            source: h.entry.source_reference || h.entry.verified_editions?.[0] || h.entry.known_for || '',
          }));

          const safety = evaluateSegmentSafety({ arabic: sourceText, sourceText, sourceLanguage, translation, targetLanguage });
          sendJson(res, 200, {
            sourceBook: sourceBookInfo.identified
              ? {
                  identified: true,
                  id: sourceBookInfo.book.id,
                  domain: sourceBookInfo.book.domain,
                  arabicTitle: sourceBookInfo.book.arabic_title,
                  englishTitle: sourceBookInfo.book.english_title,
                  bengaliTitle: sourceBookInfo.book.bengali_title,
                  author: sourceBookInfo.book.author_arabic,
                }
              : { identified: false, book: null },
            references: hits,
            safety,
          }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/tts/preview') {
          const body = await readJsonBody(req);
          const reqVoiceId = String(body.voiceId || 'kokoro_en_george');
          const cloudVoice = GEMINI_STUDIO_MALE_VOICES.find((v) => v.id === reqVoiceId);
          let preview;
          if (cloudVoice) {
            const userKey = String(req.headers['x-user-gemini-key'] || '').trim();
            const key = userKey || config.geminiApiKey;
            if (!key) {
              sendJson(res, 503, { error: 'GEMINI_API_KEY is not configured for Gemini Studio TTS preview.' }, extCors);
              return;
            }
            const synth = await synthesizeGeminiStudioMaleWav({
              apiKey: key,
              text: body.text ? String(body.text) : 'In Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, and the methodology of the Salaf.',
              voiceName: cloudVoice.voiceName,
            });
            preview = { ...synth, cached: false };
          } else {
            preview = await ttsService.synthesizePreview({
              voiceId: reqVoiceId,
              text: body.text ? String(body.text) : '',
              speed: body.speed,
              style: body.style ? String(body.style) : '',
              customEndpoint: body.customEndpoint ? String(body.customEndpoint).trim() : '',
            });
          }
          res.writeHead(200, {
            'Content-Type': preview.contentType,
            'Content-Length': String(preview.wavBuffer.length),
            'Cache-Control': 'no-store',
            'X-DarsVoice-TTS-Engine': String(preview.engine || 'local'),
            'X-DarsVoice-TTS-Cached': preview.cached ? '1' : '0',
            ...extCors,
          });
          res.end(preview.wavBuffer);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/test-mode/local-pipeline') {
          const body = await readJsonBody(req);
          const targetLanguage = body.targetLanguage === 'bn' ? 'bn' : 'en';
          const arabic = String(
            body.arabic ||
              'أما بعد: فإن أعظم ما أمر الله به هو التوحيد، وهو إفراد الله تعالى بالعبادة. وأعظم ما نهى الله عنه هو الشرك، وقد بيّن ذلك أهل العلم من السلف الصالح.'
          ).slice(0, 1200);
          const referenceTranslation =
            targetLanguage === 'bn'
              ? 'অতঃপর, আল্লাহ যে সবচেয়ে মহান বিষয়ের আদেশ দিয়েছেন তা হলো তাওহীদ, আর তা হলো একমাত্র আল্লাহ তাআলার জন্য ইবাদতকে একনিষ্ঠ করা। আর আল্লাহ যা থেকে সবচেয়ে বেশি নিষেধ করেছেন তা হলো শিরক। সালাফে সালিহীনের আলেমগণ এটি স্পষ্টভাবে ব্যাখ্যা করেছেন।'
              : 'To proceed: The greatest thing Allah has commanded is Tawheed, which is singling out Allah Almighty in worship. And the greatest thing Allah has forbidden is Shirk. This has been explained clearly by the scholars of the righteous Salaf.';

          const sourceBookInfo = kbRetriever ? kbRetriever.identifySourceBook(arabic) : { identified: false, book: null };
          const kbHits = kbRetriever
            ? kbRetriever.retrieve(arabic, 6, { activeBookId: sourceBookInfo.book?.id || null }).map((h) => ({
                kind: h.kind,
                id: h.id,
                arabic: h.entry.arabic || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
                english: h.entry.english || h.entry.english_title || '',
                bengali: h.entry.bengali || h.entry.bengali_title || '',
              }))
            : [];
          const safety = evaluateSegmentSafety({ arabic, translation: referenceTranslation, targetLanguage });
          const voiceId = String(body.voiceId || (targetLanguage === 'bn' ? 'piper_bn_spk0' : 'kokoro_en_george'));

          sendJson(res, 200, {
            mode: 'LOCAL_COMPONENT_TEST',
            honestLabel:
              'Runs real Stage 2 KB retrieval + Theological Safety Gate locally, then triggers real local open-weight male TTS preview (no live LLM inference claimed).',
            targetLanguage,
            voiceId,
            arabic,
            verifiedReferenceText: referenceTranslation,
            sourceBook: sourceBookInfo.identified ? sourceBookInfo.book.english_title : null,
            kbHits,
            safety,
          }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/sessions/recent') {
          const body = await readJsonBody(req);
          const updated = saveRecentSession(recentSessionsPath, body);
          sendJson(res, 200, { sessions: updated }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/session/token') {
          const body = await readJsonBody(req);
          const sourceLanguage = isValidSourceLanguage(body.sourceLanguage) ? body.sourceLanguage : 'ar';
          const targetLanguage = String(body.targetLanguage || 'en').trim();
          const voiceId = String(body.voiceId || 'auto').trim();
          const lectureContext = String(body.lectureTitle || '').trim();
          const activeBookId = body.activeBookId ? String(body.activeBookId).trim() : null;
          let resolvedBook = null;
          if (kbRetriever) {
            if (activeBookId) {
              resolvedBook = kbRetriever.books.find((b) => b.id === activeBookId) || null;
            } else if (lectureContext) {
              const det = kbRetriever.identifySourceBook(lectureContext);
              if (det.identified) resolvedBook = det.book;
            }
          }

          if (!isValidTargetLanguage(targetLanguage)) {
            sendJson(res, 400, { error: `Unsupported target language "${targetLanguage}". Choose "en" or "bn".` });
            return;
          }
          if (!isValidVoiceId(voiceId)) {
            sendJson(res, 400, { error: `Unsupported or non-male voice "${voiceId}". Choose a verified male narrator voice.` });
            return;
          }

          const userKey = String(req.headers['x-user-gemini-key'] || '').trim();
          const effectiveKey = userKey || config.geminiApiKey;
          if (!effectiveKey) {
            sendJson(res, 503, {
              code: 'API_KEY_MISSING',
              error:
                'GEMINI_API_KEY is not configured. Copy .env.example to .env, add a Free Tier key from Google AI Studio (aistudio.google.com/apikey), and restart DarsVoice.',
              quota: quotaGuard.getStatus(),
            });
            return;
          }

          if (body.replaceSessionId) {
            quotaGuard.endSession(String(body.replaceSessionId));
            accountStore.releaseActiveSession({ user: resolvedAuth?.user || null, ipHash });
          }

          const idemKey = String(req.headers['x-idempotency-key'] || '').trim();
          let acctStart = null;
          if (!userKey) {
            acctStart = accountStore.consumeSessionStart({
              user: resolvedAuth?.user || null,
              ipHash,
              limits: accountQuotaLimits,
              idempotencyKey: idemKey,
            });
            if (!acctStart.ok) {
              sendJson(res, 429, {
                code: acctStart.code,
                error: acctStart.error,
                quota: { ...quotaGuard.getStatus(), account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) },
              }, extCors);
              return;
            }
          }

          const reservation = quotaGuard.startSession({ targetLanguage, voiceId });
          if (!reservation.ok) {
            if (acctStart?.ok && !acctStart.idempotentReplay) {
              accountStore.releaseActiveSession({ user: resolvedAuth?.user || null, ipHash });
            }
            sendJson(res, 429, {
              code: reservation.error.code,
              error: reservation.error.message,
              quota: { ...quotaGuard.getStatus(), account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) },
            }, extCors);
            return;
          }

          try {
            const minted = await mintTokenImpl({
              apiKey: effectiveKey,
              model: config.translateModel,
              sourceLanguage,
              targetLanguage,
              voiceId,
              ttlMinutes: config.ephemeralTokenTtlMinutes,
              sourceBook: resolvedBook,
            });

            diagnostics.record('token_minted', `Target=${targetLanguage}, voice=${voiceId}${resolvedBook ? `, book=${resolvedBook.id}` : ''}`);
            const updatedAcct = accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits });
            sendJson(res, 200, {
              sessionId: reservation.sessionId,
              wsUrl: minted.wsUrl,
              model: minted.model,
              targetLanguage: minted.targetLanguage,
              voiceId: minted.voiceId,
              sourceBookIdentified: Boolean(resolvedBook),
              sourceBookTitle: resolvedBook ? resolvedBook.english_title : null,
              expireTime: minted.expireTime,
              newSessionExpireTime: minted.newSessionExpireTime,
              quota: { ...quotaGuard.getStatus(), account: updatedAcct },
            }, extCors);
          } catch (err) {
            quotaGuard.endSession(reservation.sessionId);
            accountStore.releaseActiveSession({ user: resolvedAuth?.user || null, ipHash });
            diagnostics.record('error', `Token mint failed: ${err.message}`);
            if (err.code === 'RESOURCE_EXHAUSTED' || err.statusCode === 429) {
              quotaGuard.recordUpstreamRateLimit(err.message, 60);
            }
            sendJson(res, err.statusCode || 502, {
              code: err.code || 'TOKEN_MINT_FAILED',
              error: err.message || 'Failed to mint ephemeral session token.',
              quota: { ...quotaGuard.getStatus(), account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) },
            }, extCors);
          }
          return;
        }

        if (req.method === 'POST' && pathname === '/api/session/heartbeat') {
          const body = await readJsonBody(req);
          const sessionId = String(body.sessionId || '');
          const result = quotaGuard.recordHeartbeat(sessionId, {
            deltaAudioSeconds: body.deltaAudioSeconds,
            reportedPromptTokens: body.reportedPromptTokens,
            reportedResponseTokens: body.reportedResponseTokens,
          });
          const userKey = String(req.headers['x-user-gemini-key'] || '').trim();
          const idemKey = String(req.headers['x-idempotency-key'] || '').trim();
          const updatedAcct = userKey
            ? accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits })
            : accountStore.recordAudioUsage({
                user: resolvedAuth?.user || null,
                ipHash,
                deltaSeconds: body.deltaAudioSeconds,
                limits: accountQuotaLimits,
                idempotencyKey: idemKey,
              });
          sendJson(res, 200, { ...result, quota: { ...result.status, account: updatedAcct } }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/session/rate-limit') {
          const body = await readJsonBody(req);
          if (body.sessionId) {
            quotaGuard.endSession(String(body.sessionId));
            accountStore.releaseActiveSession({ user: resolvedAuth?.user || null, ipHash });
          }
          diagnostics.record('error', `Rate limit: ${body.message || '429'}`);
          quotaGuard.recordUpstreamRateLimit(
            String(body.message || 'Upstream rate limit hit'),
            Math.max(15, Math.min(Number(body.cooldownSeconds) || 60, 300))
          );
          sendJson(res, 200, { ok: true, quota: { ...quotaGuard.getStatus(), account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) } }, extCors);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/session/end') {
          const body = await readJsonBody(req);
          const result = quotaGuard.endSession(String(body.sessionId || ''));
          accountStore.releaseActiveSession({ user: resolvedAuth?.user || null, ipHash });
          diagnostics.record('session_ended', `Session closed (existed=${result.ok})`);
          sendJson(res, 200, { ...result, quota: { ...result.status, account: accountStore.getAccountQuotaStatus({ user: resolvedAuth?.user || null, ipHash, limits: accountQuotaLimits }) } }, extCors);
          return;
        }

        sendJson(res, 404, { error: 'Unknown API endpoint' });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        serveStatic(req, res, pathname);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      diagnostics.record('error', err.message || 'Internal server error');
      sendJson(res, err.statusCode || 500, {
        error: err.message || 'Internal server error',
      });
    }
  });

  server.on('listening', () => {
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      boundPort = addr.port;
    }
  });

  server.on('close', () => {
    ttsService?.close?.().catch?.(() => {});
    accountStore?.close?.();
  });

  return { server, quotaGuard, accountStore, config, csrfToken, diagnostics };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { server, config } = createDarsVoiceServer();
  server.listen(config.port, config.host, () => {
    const keyState = config.geminiApiKey ? 'configured (server-only)' : 'MISSING — add GEMINI_API_KEY to .env';
    console.log(`DarsVoice running at http://${config.host}:${config.port}`);
    console.log(`Routes: / (Home) | /dars-room (Studio) | /player.html (Companion)`);
    console.log(`Model: ${config.translateModel} | Voices: Male-only | API key: ${keyState}`);
  });
}
