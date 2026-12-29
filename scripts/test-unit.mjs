import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseYouTubeInput } from '../public/js/youtube-url.js';
import {
  base64ToBytes,
  bytesToBase64,
  computeRmsFromInt16,
  downsampleFloat32ToInt16,
  isLeadingZeroPcmChunk,
  pcm16LeBytesToFloat32,
} from '../public/js/pcm-utils.js';
import { buildEphemeralTokenPayload } from '../server/token-service.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';
import { createDarsVoiceServer } from '../server/index.mjs';
import { GeminiLiveTranslateClient } from '../public/js/gemini-live-client.js';
import { deduplicateBoundaryOverlap, extractSpokenNumbers } from '../server/text-continuity.mjs';
import { evaluateSegmentSafety } from '../server/safety-gate.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 1. YouTube URL Parser
await test('youtube-url: parses watch, live, youtu.be, embed, shorts, mobile URLs and rejects arbitrary text', () => {
  const sampleId = 'AbCdEfGhIjK';
  for (const raw of [
    `https://www.youtube.com/watch?v=${sampleId}`,
    `https://m.youtube.com/watch?v=${sampleId}&t=42s`,
    `https://www.youtube.com/live/${sampleId}?feature=share`,
    `https://youtu.be/${sampleId}`,
    `https://www.youtube.com/embed/${sampleId}`,
    `https://www.youtube.com/shorts/${sampleId}`,
  ]) {
    const res = parseYouTubeInput(raw, 'http://127.0.0.1:3000');
    assert.equal(res.ok, true, `Expected valid parse for ${raw}`);
    assert.equal(res.videoId, sampleId);
    assert.ok(res.embedUrl.includes('origin=http%3A%2F%2F127.0.0.1%3A3000'));
  }
  // Never convert bare arbitrary text or channel handles into video IDs
  const bareText = parseYouTubeInput('alharamdars');
  assert.equal(bareText.ok, false);
  assert.equal(bareText.kind, 'invalid');
  const bareHandle = parseYouTubeInput('@twjehdm');
  assert.equal(bareHandle.ok, false);
  assert.equal(bareHandle.kind, 'channel');
});

await test('youtube-url: classifies Haramain channels and rejects non-YouTube hosts', () => {
  const haram = parseYouTubeInput('https://youtube.com/@twjehdm');
  assert.equal(haram.ok, false);
  assert.equal(haram.kind, 'channel');
  assert.equal(haram.streamsUrl, 'https://www.youtube.com/@twjehdm/streams');

  const nabawi = parseYouTubeInput('https://youtube.com/@wmngovksa');
  assert.equal(nabawi.ok, false);
  assert.equal(nabawi.kind, 'channel');
  assert.equal(nabawi.streamsUrl, 'https://www.youtube.com/@wmngovksa/streams');

  const nonYt = parseYouTubeInput('https://example.com/watch?v=AbCdEfGhIjK');
  assert.equal(nonYt.ok, false);
  assert.equal(nonYt.kind, 'invalid');
});

// 2. PCM Math Utilities
await test('pcm-utils: downsamples 48kHz sine wave to 16kHz Int16 and round-trips cleanly', () => {
  const srcRate = 48000;
  const durationSec = 0.1; // 100 ms -> 4800 src samples -> 1600 dst samples
  const src = new Float32Array(srcRate * durationSec);
  for (let i = 0; i < src.length; i++) {
    src[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / srcRate);
  }
  const int16 = downsampleFloat32ToInt16(src, srcRate, 16000);
  assert.equal(int16.length, 1600);

  const rms = computeRmsFromInt16(int16);
  // 0.5 amplitude sine wave has RMS ~ 0.3535
  assert.ok(rms > 0.33 && rms < 0.37, `Unexpected RMS ${rms}`);

  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  const b64 = bytesToBase64(bytes);
  const decoded = base64ToBytes(b64);
  assert.equal(decoded.byteLength, 3200);

  const floatBack = pcm16LeBytesToFloat32(decoded);
  assert.equal(floatBack.length, 1600);
  assert.ok(Math.abs(floatBack[100] - int16[100] / 32768) < 1e-5);
});

await test('pcm-utils: filters empty and <=4-byte all-zero leading PCM chunks', () => {
  assert.equal(isLeadingZeroPcmChunk(new Uint8Array([])), true);
  assert.equal(isLeadingZeroPcmChunk(new Uint8Array([0, 0])), true);
  assert.equal(isLeadingZeroPcmChunk(new Uint8Array([0, 0, 0, 0])), true);
  assert.equal(isLeadingZeroPcmChunk(new Uint8Array([0, 1, 0, 0])), false);
  assert.equal(isLeadingZeroPcmChunk(new Uint8Array([0, 0, 0, 0, 0, 0])), false);
});

// 3. Ephemeral Token Payload Builder
await test('token-service: builds valid English/Bengali locked setup with sibling speechConfig', () => {
  const enAuto = buildEphemeralTokenPayload({
    model: 'gemini-4-live-translate',
    targetLanguage: 'en',
    voiceId: 'auto',
    ttlMinutes: 30,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(enAuto.uses, 1);
  assert.equal(enAuto.bidiGenerateContentSetup.model, 'models/gemini-4-live-translate');
  assert.equal(enAuto.bidiGenerateContentSetup.generationConfig.translationConfig.targetLanguageCode, 'en');
  assert.equal(enAuto.bidiGenerateContentSetup.generationConfig.translationConfig.echoTargetLanguage, false);
  assert.equal('speechConfig' in enAuto.bidiGenerateContentSetup.generationConfig, false);
  assert.ok(enAuto.bidiGenerateContentSetup.systemInstruction.parts[0].text.includes('Tawheed'));

  const bnPreset = buildEphemeralTokenPayload({
    model: 'gemini-4-live-translate',
    targetLanguage: 'bn',
    voiceId: 'Charon',
    ttlMinutes: 30,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(bnPreset.bidiGenerateContentSetup.generationConfig.translationConfig.targetLanguageCode, 'bn');
  assert.equal(
    bnPreset.bidiGenerateContentSetup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    'Charon'
  );
  // Ensure speechConfig is NOT nested inside translationConfig
  assert.equal('speechConfig' in bnPreset.bidiGenerateContentSetup.generationConfig.translationConfig, false);
  assert.ok(bnPreset.bidiGenerateContentSetup.systemInstruction.parts[0].text.includes('তাওহীদ'));

  assert.throws(() => buildEphemeralTokenPayload({ model: 'gemini-4-live-translate', targetLanguage: 'fr' }));
  assert.throws(() => buildEphemeralTokenPayload({ model: 'gemini-4-live-translate', targetLanguage: 'en', voiceId: 'InvalidVoice' }));
});

// 4. Free-Tier Quota Guard
await test('quota-guard: enforces concurrent limit, TPM cap, heartbeat accounting, and release', () => {
  const tmpLedger = path.join(os.tmpdir(), `darsvoice-quota-test-${Date.now()}.json`);
  const guard = new FreeTierQuotaGuard(
    {
      dataDir: os.tmpdir(),
      translateModel: 'gemini-4-live-translate',
      maxConcurrentSessions: 1,
      freeTierTpmLimit: 20000,
      tpmSafetyRatio: 0.85,
      dailySessionLimit: 10,
      dailyMinutesLimit: 60,
    },
    tmpLedger
  );

  const t0 = 1_700_000_000_000;
  const s1 = guard.startSession({ targetLanguage: 'en', voiceId: 'auto', estimatedSetupTokens: 350 }, t0);
  assert.equal(s1.ok, true);

  // Second concurrent session must be rejected
  const s2 = guard.startSession({ targetLanguage: 'bn', voiceId: 'auto' }, t0 + 1000);
  assert.equal(s2.ok, false);
  assert.equal(s2.error.code, 'MAX_CONCURRENT_SESSIONS');

  // Heartbeat adds 10s * 25 tok/s = 250 tokens
  const hb = guard.recordHeartbeat(s1.sessionId, { deltaAudioSeconds: 10 }, t0 + 10_000);
  assert.equal(hb.ok, true);
  assert.equal(hb.status.rollingTpm, 600);

  // Ending session releases concurrent slot
  guard.endSession(s1.sessionId, t0 + 12_000);
  assert.equal(guard.getStatus(t0 + 12_000).activeSessions, 0);

  // Upstream rate limit cooldown blocks immediate restart
  guard.recordUpstreamRateLimit('429 limit', 45, t0 + 13_000);
  const blocked = guard.startSession({ targetLanguage: 'en', voiceId: 'auto' }, t0 + 20_000);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'UPSTREAM_COOLDOWN');

  // Allowed again after cooldown expires
  const resumed = guard.startSession({ targetLanguage: 'bn', voiceId: 'auto' }, t0 + 60_000);
  assert.equal(resumed.ok, true);
  fs.rmSync(tmpLedger, { force: true });
});

// 5. HTTP Server Security, Static Assets, and Ephemeral Token Lifecycle
await test('http-server: enforces CSRF, hides API key, serves UI with CSP, and tracks sessions', async () => {
  const tmpLedger = path.join(os.tmpdir(), `darsvoice-srv-test-${Date.now()}.json`);
  const fakeSecretKey = 'FAKE_SECRET_DO_NOT_LEAK_12345';
  const testConfig = {
    rootDir: process.cwd(),
    publicDir: path.join(process.cwd(), 'public'),
    dataDir: os.tmpdir(),
    host: '127.0.0.1',
    port: 0,
    geminiApiKey: fakeSecretKey,
    translateModel: 'gemini-4-live-translate',
    apiVersion: 'v1beta',
    maxConcurrentSessions: 1,
    freeTierTpmLimit: 20000,
    tpmSafetyRatio: 0.85,
    dailySessionLimit: 10,
    dailyMinutesLimit: 60,
    ephemeralTokenTtlMinutes: 30,
  };

  const quotaGuard = new FreeTierQuotaGuard(testConfig, tmpLedger);
  const { server } = createDarsVoiceServer({
    config: testConfig,
    quotaGuard,
    mintTokenImpl: async ({ targetLanguage, voiceId }) => ({
      token: 'auth_tokens/mock_ephemeral_token',
      wsUrl: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=auth_tokens%2Fmock_ephemeral_token',
      model: 'models/gemini-4-live-translate',
      targetLanguage,
      voiceId,
      expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
    }),
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Static HTML + CSP check for both / (Home) and /dars-room
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.ok(homeRes.headers.get('content-security-policy')?.includes("connect-src 'self' wss://generativelanguage.googleapis.com"));
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('Understand the'));
    assert.ok(homeHtml.includes('/dars-room'));
    assert.equal(homeHtml.includes(fakeSecretKey), false);

    const roomRes = await fetch(`${baseUrl}/dars-room`);
    assert.equal(roomRes.status, 200);
    const roomHtml = await roomRes.text();
    assert.ok(roomHtml.includes('Dars Room'));
    assert.equal(roomHtml.includes(fakeSecretKey), false);

    // Isolated player page
    const playerRes = await fetch(`${baseUrl}/player.html`);
    assert.equal(playerRes.status, 200);

    // Bootstrap gives CSRF token & never leaks API key
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const bootText = await bootRes.text();
    assert.equal(bootText.includes(fakeSecretKey), false);
    const boot = JSON.parse(bootText);
    assert.equal(boot.apiKeyConfigured, true);
    assert.ok(boot.csrfToken.length >= 20);

    // POST without CSRF must be blocked (403)
    const noCsrf = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'auto' }),
    });
    assert.equal(noCsrf.status, 403);

    // Valid token mint
    const mintRes = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-darsvoice-csrf': boot.csrfToken,
      },
      body: JSON.stringify({ targetLanguage: 'bn', voiceId: 'Charon' }),
    });
    assert.equal(mintRes.status, 200);
    const mintData = await mintRes.json();
    assert.ok(mintData.wsUrl.includes('BidiGenerateContentConstrained'));
    assert.equal(mintData.wsUrl.includes(fakeSecretKey), false);
    assert.equal(mintData.quota.activeSessions, 1);

    // Second concurrent mint must fail with 429
    const secondRes = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-darsvoice-csrf': boot.csrfToken,
      },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'auto' }),
    });
    assert.equal(secondRes.status, 429);

    // Static assets & worklet MIME checks
    for (const [assetPath, expectedMime] of [
      ['/styles.css', 'text/css'],
      ['/js/home.js', 'application/javascript'],
      ['/js/dars-room.js', 'application/javascript'],
      ['/js/diagnostics.js', 'application/javascript'],
      ['/js/modular-live-client.js', 'application/javascript'],
      ['/js/pcm-capture-worklet.js', 'application/javascript'],
      ['/js/pcm-playback-engine.js', 'application/javascript'],
      ['/js/gemini-live-client.js', 'application/javascript'],
      ['/js/player-page.js', 'application/javascript'],
    ]) {
      const assetRes = await fetch(`${baseUrl}${assetPath}`);
      assert.equal(assetRes.status, 200, `Expected 200 for ${assetPath}`);
      assert.ok(
        assetRes.headers.get('content-type')?.includes(expectedMime),
        `Expected ${expectedMime} for ${assetPath}`
      );
    }

    // Heartbeat updates quota and returns quota object for UI sync
    const hbRes = await fetch(`${baseUrl}/api/session/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-darsvoice-csrf': boot.csrfToken,
      },
      body: JSON.stringify({ sessionId: mintData.sessionId, deltaAudioSeconds: 10 }),
    });
    assert.equal(hbRes.status, 200);
    const hbData = await hbRes.json();
    assert.equal(hbData.quota.rollingTpm, 600);

    // End session releases slot and returns quota object for immediate UI reset
    const endRes = await fetch(`${baseUrl}/api/session/end`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-darsvoice-csrf': boot.csrfToken,
      },
      body: JSON.stringify({ sessionId: mintData.sessionId }),
    });
    assert.equal(endRes.status, 200);
    const endData = await endRes.json();
    assert.equal(endData.status.activeSessions, 0);
    assert.equal(endData.quota.activeSessions, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpLedger, { force: true });
  }
});

// 6. GeminiLiveTranslateClient protocol lifecycle, GoAway refresh, stale-socket isolation & voice watchdog
await test('gemini-live-client: handles setupComplete, audio frames, GoAway refresh, stale socket block, and quota stop', async () => {
  const originalWebSocket = globalThis.WebSocket;
  const sockets = [];

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = MockWebSocket.CONNECTING;
      this.sent = [];
      this.closedWith = null;
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState !== MockWebSocket.CONNECTING) return;
        this.readyState = MockWebSocket.OPEN;
        this.onopen?.();
      });
    }

    send(data) {
      this.sent.push(JSON.parse(data));
    }

    emitMessage(obj) {
      this.onmessage?.({ data: JSON.stringify(obj) });
    }

    close(code = 1000, reason = '') {
      this.readyState = MockWebSocket.CLOSED;
      this.closedWith = { code, reason };
      this.onclose?.({ code, reason });
    }
  }

  globalThis.WebSocket = MockWebSocket;

  const receivedAudio = [];
  const errors = [];
  const states = [];
  let tokenCount = 0;
  let endedSessions = [];
  let rateLimitReports = [];

  try {
    const client = new GeminiLiveTranslateClient({
      requestToken: async ({ targetLanguage, voiceId, replaceSessionId }) => {
        tokenCount += 1;
        return {
          sessionId: `sess-${tokenCount}`,
          wsUrl: `wss://mock.local/constrained?n=${tokenCount}`,
          model: 'models/gemini-4-live-translate',
          targetLanguage,
          voiceId,
          replaceSessionId,
          expireTime: new Date(Date.now() + 1800_000).toISOString(),
        };
      },
      sendHeartbeat: async () => ({ ok: true }),
      endSession: async (sid) => {
        endedSessions.push(sid);
        return { ok: true };
      },
      reportRateLimit: async (sid, msg) => {
        rateLimitReports.push({ sid, msg });
        return { ok: true };
      },
      onAudioChunk: (chunk) => receivedAudio.push(chunk),
      onStatusChange: (s) => states.push(s.state),
      onError: (msg, meta) => errors.push({ msg, meta }),
    });

    await client.start({ targetLanguage: 'bn', voiceId: 'Charon' });
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(sockets.length, 1);
    const ws1 = sockets[0];
    assert.deepEqual(ws1.sent[0], { setup: { model: 'models/gemini-4-live-translate' } });

    // Before setupComplete, PCM chunks must NOT be transmitted
    const pcmChunk = new Int16Array(1600).fill(1000);
    assert.equal(client.sendPcm16kChunk(pcmChunk, 0.05), false);

    // Complete handshake
    ws1.emitMessage({ setupComplete: {} });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(client.state, 'live');

    // Now PCM chunk transmits cleanly via realtimeInput.audio
    assert.equal(client.sendPcm16kChunk(pcmChunk, 0.05), true);
    assert.equal(ws1.sent[1].realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');

    // Receive translated 24 kHz audio
    ws1.emitMessage({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AQIDBAUG' } }],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(receivedAudio.length, 1);
    assert.equal(receivedAudio[0].sampleRate, 24000);

    // GoAway triggers clean single-socket replacement with zero dual playback
    ws1.emitMessage({ goAway: { timeLeft: '45s' } });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(sockets.length, 2);
    assert.equal(ws1.readyState, MockWebSocket.CLOSED);

    // Stale message on old socket ws1 MUST be ignored (no duplicate voice!)
    ws1.emitMessage({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: '////////' } }],
        },
      },
    });
    assert.equal(receivedAudio.length, 1);

    // Complete handshake on ws2, then simulate 429 quota close -> must NOT auto-reconnect
    const ws2 = sockets[1];
    ws2.emitMessage({ setupComplete: {} });
    await new Promise((r) => setTimeout(r, 10));
    ws2.close(1011, 'RESOURCE_EXHAUSTED: Free tier TPM quota exceeded');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(client.state, 'error');
    assert.equal(rateLimitReports.length, 1);
    assert.equal(sockets.length, 2); // No retry spam after quota hit!

    // Clean stop releases without errors
    await client.stop({ reason: 'Done' });
    assert.equal(client.state, 'idle');
  } finally {
    globalThis.WebSocket = originalWebSocket;
  }
});

// 7. DarsVoice 2.2 Text Continuity & Expanded Safety Gate
await test('text-continuity + safety-gate v2.2: strips overlap, checks numerals, and blocks unspoken hadith grades', () => {
  // Boundary-overlap deduplication
  const dedupEn = deduplicateBoundaryOverlap(
    'Indeed the greatest command is Tawheed and worship.',
    'Tawheed and worship are the foundation of every deed.'
  );
  assert.equal(dedupEn.overlapWordsRemoved, 3);
  assert.equal(dedupEn.text, 'are the foundation of every deed.');

  const dedupBn = deduplicateBoundaryOverlap(
    'একমাত্র আল্লাহর ইবাদত করাই হলো মূল',
    'করাই হলো মূল তাওহীদের শিক্ষা।'
  );
  assert.equal(dedupBn.overlapWordsRemoved, 3);
  assert.equal(dedupBn.text, 'তাওহীদের শিক্ষা।');

  // Preserve internal repetition (zero cross-boundary match)
  const noOverlap = deduplicateBoundaryOverlap('Peace be upon him.', 'Verily, verily Allah is Forgiving.');
  assert.equal(noOverlap.overlapWordsRemoved, 0);
  assert.equal(noOverlap.text, 'Verily, verily Allah is Forgiving.');

  // Eastern Arabic & Bengali digits extraction
  assert.deepEqual(extractSpokenNumbers('في الباب ١٢ ذكر ٣ شروط سنة 728'), ['12', '3', '728']);

  // Unspoken Hadith grade blocked
  const badGradeEn = evaluateSegmentSafety({
    arabic: 'روى بعض أهل العلم حديثا عن النبي صلى الله عليه وسلم في فضل الصدق',
    translation: 'Some scholars narrated an authentic hadith from the Prophet regarding truthfulness.',
    targetLanguage: 'en',
  });
  assert.equal(badGradeEn.passed, false);
  assert.ok(badGradeEn.criticalErrors.some((e) => e.startsWith('UNSPOKEN_GRADE_INSERTED')));

  const badGradeBn = evaluateSegmentSafety({
    arabic: 'روى بعض أهل العلم حديثا في فضل الصدق',
    translation: 'কিছু আলেম সত্যবাদিতার ফযীলত সম্পর্কে একটি সহীহ হাদীস বর্ণনা করেছেন।',
    targetLanguage: 'bn',
  });
  assert.equal(badGradeBn.passed, false);
  assert.ok(badGradeBn.criticalErrors.some((e) => e.startsWith('UNSPOKEN_GRADE_INSERTED')));

  // Spoken Hadith grade allowed
  const okGradeEn = evaluateSegmentSafety({
    arabic: 'رواه البخاري في الحديث الصحيح عن عمر',
    translation: 'Al-Bukhari narrated it in the authentic hadith from Umar.',
    targetLanguage: 'en',
  });
  assert.equal(okGradeEn.passed, true);

  // Numeral drift warning
  const drift = evaluateSegmentSafety({
    arabic: 'في الباب رقم 12 ذكر المصنف 3 شروط سنة 728',
    translation: 'In chapter 12 the author mentioned conditions in 728.',
    targetLanguage: 'en',
  });
  assert.ok(drift.warnings.some((w) => w.startsWith('NUMERAL_DRIFT_RISK') && w.includes('3')));

  const noDriftBn = evaluateSegmentSafety({
    arabic: 'في الباب رقم 12 ذكر المصنف 3 شروط سنة 728',
    translation: '১২ নম্বর অধ্যায়ে গ্রন্থকার ৩টি শর্ত ৭২৮ হিজরীতে উল্লেখ করেছেন।',
    targetLanguage: 'bn',
  });
  assert.equal(noDriftBn.warnings.some((w) => w.startsWith('NUMERAL_DRIFT_RISK')), false);

  // Bare "سنة <year>" (Hijri year) must NOT trigger term_sunnah false positive
  const hijriYear = evaluateSegmentSafety({
    arabic: 'وقد توفي شيخ الإسلام ابن تيمية سنة 728 للهجرة رحمه الله',
    translation: 'Shaykh al-Islam Ibn Taymiyyah passed away in the year 728 AH, may Allah have mercy on him.',
    targetLanguage: 'en',
  });
  assert.equal(hijriYear.warnings.some((w) => w.includes('term_sunnah')), false);
  assert.equal(hijriYear.status, 'PASS');

  // Actual "السنة النبوية" MUST still guard term_sunnah
  const realSunnahMiss = evaluateSegmentSafety({
    arabic: 'التمسك بالسنة النبوية واجب',
    translation: 'Holding fast to the practice is required.',
    targetLanguage: 'en',
  });
  assert.equal(realSunnahMiss.warnings.some((w) => w.includes('term_sunnah')), true);
});

if (!process.exitCode) {
  console.log(`\nAll ${passed} isolated unit & server tests passed.`);
}
