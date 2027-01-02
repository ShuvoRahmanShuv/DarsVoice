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
import { deduplicateBoundaryOverlap, extractSessionTermLocks, extractSpokenNumbers } from '../server/text-continuity.mjs';
import { evaluateSegmentSafety } from '../server/safety-gate.mjs';
import { IslamicKBRetriever, normalizeMultilingual } from '../server/kb-retriever.mjs';
import { normalizeTextForSpeech, truncateAtSentenceBoundary } from '../server/tts-text-normalizer.mjs';
import { runModularChunkTranslation, callGeminiFlashJson, shouldTriggerRefinement, matchesTargetTermMorphologically } from '../server/modular-service.mjs';
import {
  applyGainNodeSmooth,
  applyVolumeToYouTubePlayer,
  clampVolumePercent,
  computeDuckedGain,
  toggleMutePercent,
} from '../public/js/volume-control.js';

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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darsvoice-srv-test-'));
  const tmpLedger = path.join(tmpDir, 'quota.json');
  const fakeSecretKey = 'FAKE_SECRET_DO_NOT_LEAK_12345';
  const testConfig = {
    rootDir: process.cwd(),
    publicDir: path.join(process.cwd(), 'public'),
    dataDir: tmpDir,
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

    // Local montage MP4 must serve video/mp4 with 200 and RFC 9110 206 Range responses
    const mp4Full = await fetch(`${baseUrl}/media/hero-scholars-montage.mp4`);
    assert.equal(mp4Full.status, 200);
    assert.ok(mp4Full.headers.get('content-type')?.includes('video/mp4'));
    await mp4Full.body?.cancel();
    const mp4Range = await fetch(`${baseUrl}/media/hero-scholars-montage.mp4`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(mp4Range.status, 206);
    assert.equal(mp4Range.headers.get('content-range')?.startsWith('bytes 0-1023/'), true);
    assert.equal((await mp4Range.arrayBuffer()).byteLength, 1024);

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

// 10. v2.4 Multilingual KB, TTS Normalizer, Bidirectional Safety Gate & Session Term Locks
await test('v2.4-multilingual-kb-tts-safety: BN/EN/mixed KB retrieval, TTS normalization, bidirectional guards', () => {
  const normBn = normalizeMultilingual('কিতাবুত তাওহীদ — ২০২৬ API latency!');
  assert.ok(normBn.includes('তাওহীদ'), `Bengali chars stripped: ${normBn}`);
  assert.ok(normBn.includes('2026'), `Bengali digits not normalized: ${normBn}`);
  assert.ok(normBn.includes('api latency'));

  const kb = new IslamicKBRetriever(path.join(process.cwd(), 'knowledge-base'));
  assert.ok(kb.bnEnTerms.length >= 55, `Expected >=55 BN<->EN terms, got ${kb.bnEnTerms.length}`);

  const bnHits = kb.retrieveMultilingual('ঢাকা থেকে WebSocket caching এবং তাওহীদ বিষয়ক আলোচনা', { sourceLanguage: 'bn', targetLanguage: 'en', topK: 8 });
  const ids = bnHits.map((h) => h.id);
  assert.ok(ids.includes('bn_en_tawheed'), `Missing tawheed in BN hits: ${ids.join(', ')}`);
  assert.ok(ids.includes('bn_en_dhaka'), `Missing dhaka in BN hits: ${ids.join(', ')}`);
  assert.ok(ids.includes('bn_en_websocket'), `Missing websocket in BN hits: ${ids.join(', ')}`);

  const locks = extractSessionTermLocks([], [{ id: 'bn_en_tawheed', source: 'তাওহীদ', english: 'Tawheed', bengali: 'তাওহীদ' }], 'This discusses Tawheed clearly.', 'en');
  assert.equal(locks.length, 1);
  assert.equal(locks[0].target, 'Tawheed');

  // TTS normalizer: expands units/%, applies Bangla phonetic fixes, truncates cleanly on sentence boundary
  const enNorm = normalizeTextForSpeech('Streamed 16 kHz audio over WebSocket with 95% reliability.', 'en', { engine: 'gemini' });
  assert.ok(enNorm.includes('16 kilohertz') && enNorm.includes('95 percent') && enNorm.includes('web socket'), enNorm);
  const bnNorm = normalizeTextForSpeech('আব্দুর রাজ্জাক আল-বদর শিরক ও সুন্নাহ সম্পর্কে 16 kHz অডিওতে 95% স্পষ্ট।', 'bn', { engine: 'piper' });
  assert.ok(bnNorm.includes('আল বদর') && bnNorm.includes('শির্ক') && bnNorm.includes('সুন্না') && bnNorm.includes('১৬ কিলোহার্টজ') && bnNorm.includes('৯৫ শতাংশ'), bnNorm);
  const trunc = truncateAtSentenceBoundary('First complete sentence. Second sentence is much longer than the cap.', 35);
  assert.equal(trunc, 'First complete sentence.');

  // Bidirectional safety gate: technical acronyms allowed in EN->BN, doctrinal reversals blocked
  const techOk = evaluateSegmentSafety({
    sourceText: 'In 2026 our API used WebSocket at 16 kHz.',
    sourceLanguage: 'en',
    translation: '২০২৬ সালে আমাদের API ১৬ কিলোহার্টজে WebSocket ব্যবহার করেছে।',
    targetLanguage: 'bn',
  });
  assert.equal(techOk.status, 'PASS');
  assert.equal(techOk.warnings.some((w) => w.startsWith('UNTRANSLATED_ENGLISH_PROSE')), false);

  const badWorship = evaluateSegmentSafety({
    sourceText: 'True worship is for Allah alone.',
    sourceLanguage: 'en',
    translation: 'সত্যিকারের পূজা একমাত্র আল্লাহর জন্য।',
    targetLanguage: 'bn',
  });
  assert.equal(badWorship.status, 'BLOCK_CRITICAL_ERROR');

  const leakBn = evaluateSegmentSafety({
    sourceText: 'তাওহীদ মূল ভিত্তি',
    sourceLanguage: 'bn',
    translation: 'Tawheed is the মূল foundation.',
    targetLanguage: 'en',
  });
  assert.ok(leakBn.warnings.includes('UNTRANSLATED_BENGALI_SCRIPT_LEAK'));

  // Source-aware token payload
  const bnToken = buildEphemeralTokenPayload({ model: 'gemini-4-live-translate', sourceLanguage: 'bn', targetLanguage: 'en', voiceId: 'Charon' });
  assert.ok(bnToken.bidiGenerateContentSetup.systemInstruction.parts[0].text.includes('Bangla'));
});

// 11. v2.4 Adaptive single-pass vs targeted Pass-2 refinement (mocked fetchImpl)
await test('v2.4-adaptive-pipeline: skips Pass 2 when clean and triggers Pass 2 on missed KB term or safety issue', async () => {
  const kb = new IslamicKBRetriever(path.join(process.cwd(), 'knowledge-base'));
  const fakePcm = Buffer.alloc(16000 * 2); // 1s non-silent sine
  for (let i = 0; i < 16000; i += 1) fakePcm.writeInt16LE(Math.round(Math.sin(i * 0.1) * 12000), i * 2);
  const dummyWav = Buffer.alloc(44 + 100);
  const fakeTts = {
    isLocalWorkerAvailable: () => false,
    synthesizePreview: async () => ({ wavBuffer: dummyWav, engine: 'mock' }),
  };

  // Case A: Clean Pass 1 with all KB terms -> 1 Flash call + 1 TTS call (Pass 2 skipped!)
  let callsA = 0;
  const fetchClean = async (url) => {
    callsA += 1;
    if (String(url).includes('flash-lite-tts')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: dummyWav.toString('base64') } }] } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              is_speech: true,
              detected_language: 'bn',
              source_transcript: 'তাওহীদ হলো মূল ভিত্তি।',
              translation: 'Tawheed is the foundation.',
              uncertain_spans: [],
              uncertain: false,
            }),
          }],
        },
      }],
    }), { status: 200 });
  };
  const resA = await runModularChunkTranslation({
    pcm16kBase64: fakePcm.toString('base64'),
    sourceLanguage: 'bn',
    targetLanguage: 'en',
    voiceId: 'gemini_charon',
    config: { geminiApiKey: 'TEST_KEY' },
    kbRetriever: kb,
    ttsService: fakeTts,
    fetchImpl: fetchClean,
  });
  assert.equal(resA.refinementTriggered, false, 'Clean Pass 1 should skip Pass 2');
  assert.equal(callsA, 2, `Expected 1 ASR+MT + 1 TTS = 2 calls, got ${callsA}`);
  assert.equal(resA.detectedLanguage, 'bn');
  assert.equal(resA.sourceTranscript, 'তাওহীদ হলো মূল ভিত্তি।');

  // Case B: Pass 1 reverses "worship" -> "পূজা" -> Pass 2 MUST trigger and recover!
  let llmCallsB = 0;
  const fetchDirty = async (url) => {
    if (String(url).includes('flash-lite-tts')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: dummyWav.toString('base64') } }] } }] }), { status: 200 });
    }
    llmCallsB += 1;
    const payload = llmCallsB === 1
      ? { is_speech: true, detected_language: 'en', source_transcript: 'True worship is for Allah alone.', translation: 'সত্যিকারের পূজা একমাত্র আল্লাহর জন্য।', uncertain_spans: [], uncertain: false }
      : { translation: 'সত্যিকারের ইবাদত একমাত্র আল্লাহর জন্য।', uncertain: false };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }), { status: 200 });
  };
  const resB = await runModularChunkTranslation({
    pcm16kBase64: fakePcm.toString('base64'),
    sourceLanguage: 'en',
    targetLanguage: 'bn',
    voiceId: 'gemini_charon',
    config: { geminiApiKey: 'TEST_KEY' },
    kbRetriever: kb,
    ttsService: fakeTts,
    fetchImpl: fetchDirty,
  });
  assert.equal(resB.refinementTriggered, true, 'Doctrinal reversal MUST trigger Pass 2 refinement');
  assert.equal(llmCallsB, 2, 'Expected Pass 1 + Pass 2 LLM calls');
  assert.equal(resB.blocked, false, 'Corrected Pass 2 should pass safety gate');
  assert.ok(resB.translation.includes('ইবাদত'));
});

// 12. v2.4 Carry-Forward Hardening Regression Tests (Fixes 3.1 – 3.5)
await test('v2.4-hardening: malformed JSON recovery, Pass 2 morphology, Bangla TTS inflections, hyphen stutter & sentence dedup', async () => {
  // 3.1 Bounded JSON retry: recovers on 2nd attempt, exhausts strictly at 2 calls on persistent bad JSON
  let jCalls1 = 0;
  const recovered = await callGeminiFlashJson({
    apiKey: 'TEST_KEY',
    expectedSchema: 'asr_mt',
    parts: [{ text: 'hello' }],
    fetchImpl: async () => {
      jCalls1 += 1;
      const body = jCalls1 === 1
        ? { candidates: [{ content: { parts: [{ text: 'NOT_VALID_JSON_BROKEN' }] } }] }
        : { candidates: [{ content: { parts: [{ text: '{"is_speech":true,"detected_language":"bn","source_transcript":"তাওহীদ","translation":"Tawheed.","uncertain":false,"uncertain_spans":[]}' }] } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    },
  });
  assert.equal(jCalls1, 2, 'Should retry malformed JSON exactly once and succeed');
  assert.equal(recovered.translation, 'Tawheed.');

  let jCalls2 = 0;
  await assert.rejects(
    () => callGeminiFlashJson({
      apiKey: 'TEST_KEY',
      expectedSchema: 'asr_mt',
      parts: [{ text: 'hello' }],
      fetchImpl: async () => {
        jCalls2 += 1;
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{bad' }] } }] }), { status: 200 });
      },
    }),
    (err) => err.code === 'MALFORMED_JSON_EXHAUSTED'
  );
  assert.equal(jCalls2, 2, 'Persistent malformed JSON MUST stop after 1 retry (2 total calls)');

  // 3.2 Direction-aware Pass 2 morphology & aliases (avoids over-execution without false matches)
  assert.equal(matchesTargetTermMorphologically('হাদীস', 'তিনি হাদীসের সনদ ব্যাখ্যা করেছেন।', 'bn'), true);
  assert.equal(matchesTargetTermMorphologically('আকীদাহ', 'আকীদার মূলনীতি স্পষ্ট।', 'bn'), true);
  assert.equal(matchesTargetTermMorphologically('হাদীস', 'তিনি ইতিহাস বর্ণনা করেছেন।', 'bn'), false);
  const skipRef = shouldTriggerRefinement({
    kbHits: [
      { kind: 'bn_en', domain: 'islamic', score: 13, bengali: 'হাদীস', aliasesBn: ['হাদিস'] },
      { kind: 'bn_en', domain: 'technical', score: 12, bengali: 'বিলম্ব (ল্যাটেন্সি)', aliasesBn: ['ল্যাটেন্সি'] },
      { kind: 'bn_en', domain: 'educational', score: 5, bengali: 'বাক্য', aliasesBn: [] },
    ],
    translation: 'এই হাদীসের সনদ এবং ল্যাটেন্সি ভালোভাবে ব্যাখ্যা করা হয়েছে।',
    targetLanguage: 'bn',
    safety: { status: 'PASS', warnings: [] },
    modelUncertain: false,
    forceTwoPass: false,
  });
  assert.equal(skipRef, false, 'Inflected Bangla terms and parenthetical synonyms should skip Pass 2');
  const needRef = shouldTriggerRefinement({
    kbHits: [{ kind: 'bn_en', domain: 'islamic', score: 13, bengali: 'তাওহীদ', aliasesBn: ['তওহীদ'] }],
    translation: 'এটি একটি সাধারণ আলোচনা।',
    targetLanguage: 'bn',
    safety: { status: 'PASS', warnings: [] },
    modelUncertain: false,
    forceTwoPass: false,
  });
  assert.equal(needRef, true, 'Missing high-priority Islamic term MUST trigger Pass 2');

  // 3.3 Bangla TTS inflected & uninflected forms (fix accidental typo guard included)
  const infBn = normalizeTextForSpeech('ইবনু তাইমিয়্যাহর উদ্ধৃতি, আকীদাহর ও সুন্নাহর ব্যাখ্যা, ইবনু তাইমিয়্যাহ এবং আকীদাহ।', 'bn', { engine: 'piper' });
  assert.ok(infBn.includes('ইবনে তাইমিআর'), `Missing ইবনে তাইমিআর in: ${infBn}`);
  assert.ok(infBn.includes('আকীদার') && infBn.includes('সুন্নার'), `Missing inflected fixes in: ${infBn}`);
  assert.ok(infBn.includes('ইবনে তাইমিআ') && infBn.includes('আকীদা।'), `Missing uninflected fixes in: ${infBn}`);

  // 3.4 Repetition safety: catch unwanted hyphenated doubles while allowing natural reduplications
  const badDup = evaluateSegmentSafety({
    sourceText: 'وعلى آله',
    sourceLanguage: 'ar',
    translation: 'এবং তাঁর পরিবার-পরিবার ও সকল সাহাবীর ওপর।',
    targetLanguage: 'bn',
  });
  assert.ok(badDup.warnings.some((w) => w.includes('REPETITION_STUTTER (পরিবার-পরিবার)')), `Expected stutter flag, got ${JSON.stringify(badDup.warnings)}`);
  const okRedup = evaluateSegmentSafety({
    sourceText: 'Speak calmly with Shaykh al-Badr.',
    sourceLanguage: 'en',
    translation: 'শাইখ আল-বদর ধীরে-ধীরে এবং মাঝে-মাঝে ছোট-বড় উদাহরণ দিয়ে বোঝান।',
    targetLanguage: 'bn',
  });
  assert.equal(okRedup.warnings.some((w) => w.startsWith('REPETITION_STUTTER')), false, `Natural reduplications must pass: ${JSON.stringify(okRedup.warnings)}`);

  // 3.5 Cross-chunk duplicate sentence dedup (bn_06a -> bn_06b) while preserving distinct sentences
  const dedupEcho = deduplicateBoundaryOverlap(
    'Regarding Kitab al-Tawheed, Shaykh al-Islam Ibn Taymiyyah explained that Aqidah and Tawheed are the foundational basis of the religion.',
    'Tawheed is the foundational basis of the religion. Therefore, it is obligatory for every student to protect it daily and stay away from Shirk.'
  );
  assert.equal(dedupEcho.duplicateSentenceRemoved, true);
  assert.equal(dedupEcho.text, 'Therefore, it is obligatory for every student to protect it daily and stay away from Shirk.');

  const keepDistinct = deduplicateBoundaryOverlap(
    'Tawheed is the foundational basis of the religion.',
    'Shirk destroys the foundational basis of the religion. Protect your belief every day.'
  );
  assert.equal(keepDistinct.duplicateSentenceRemoved, false);
  assert.ok(keepDistinct.text.startsWith('Shirk destroys'), 'Distinct opposite sentence must be preserved');
});

await test('v2.6.1-original-volume: full 0-100% range, zero floor, exact mute/unmute, ducking & YT sync', () => {
  for (const pct of [0, 1, 2, 5, 8, 10, 25, 50, 75, 100]) {
    assert.equal(clampVolumePercent(pct), pct);
  }
  assert.equal(clampVolumePercent(-10), 0);
  assert.equal(clampVolumePercent(145), 100);
  assert.equal(clampVolumePercent(1.6), 2);
  assert.equal(computeDuckedGain(0, true, true), 0, 'Muted 0% must never lift during ducking');
  assert.ok(Math.abs(computeDuckedGain(0.01, true, true) - 0.003) < 1e-6, '1% ducking must not clamp upward to 1.5%');
  assert.ok(Math.abs(computeDuckedGain(0.02, true, true) - 0.006) < 1e-6, '2% ducking must not clamp upward');
  assert.equal(computeDuckedGain(0.02, false, true), 0.02);

  const m = toggleMutePercent(2, 15);
  assert.deepEqual(m, { nextPct: 0, lastNonZeroPct: 2, muted: true });
  const u = toggleMutePercent(0, m.lastNonZeroPct);
  assert.deepEqual(u, { nextPct: 2, lastNonZeroPct: 2, muted: false });

  const calls = [];
  const fakeYt = {
    setVolume: (v) => calls.push(['setVolume', v]),
    mute: () => calls.push(['mute']),
    unMute: () => calls.push(['unMute']),
  };
  assert.deepEqual(applyVolumeToYouTubePlayer(fakeYt, 0), { pct: 0, muted: true, applied: true });
  assert.deepEqual(applyVolumeToYouTubePlayer(fakeYt, 1), { pct: 1, muted: false, applied: true });
  assert.deepEqual(applyVolumeToYouTubePlayer(fakeYt, 2), { pct: 2, muted: false, applied: true });
  assert.deepEqual(calls, [
    ['setVolume', 0], ['mute'],
    ['unMute'], ['setVolume', 1],
    ['unMute'], ['setVolume', 2],
  ]);

  const gainCalls = [];
  const fakeGain = { gain: { value: 0.2, cancelScheduledValues: (t) => gainCalls.push(['cancel', t]), setValueAtTime: (v, t) => gainCalls.push(['set', v, t]), linearRampToValueAtTime: (v, t) => gainCalls.push(['ramp', v, t]) } };
  applyGainNodeSmooth(fakeGain, { currentTime: 1.0 }, 0);
  assert.deepEqual(gainCalls[gainCalls.length - 1], ['ramp', 0, 1.015]);
});

await test('v2.6.2-hero-3d-math: exact WebGL-to-CSS3D corner alignment, curved arcs & clean handoff', async () => {
  const {
    CROSSFADE_MS,
    computeCameraPose,
    computeCss3dMatrix,
    computeDevicePose,
    computePrerollEtaMs,
    computeVideoHandoff,
    mulMat4,
    projectCornerWithCss3d,
    selectNextRecycleScholar,
  } = await import('../public/js/hero-3d-math.js');

  // Build synthetic camera inverse matrix (translated to z=-7.65) and rotated tilted object matrix
  const camInv = new Float64Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, -0.24, -7.65, 1,
  ]);
  const angY = -0.22;
  const angX = 0.08;
  const cy = Math.cos(angY); const sy = Math.sin(angY);
  const cx = Math.cos(angX); const sx = Math.sin(angX);
  const rotY = new Float64Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]);
  const rotX = new Float64Array([1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1]);
  const trans = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.35, -0.1, 1.55, 1]);
  const objWorld = mulMat4(trans, mulMat4(rotY, rotX));

  const fovDeg = 34;
  const stageH = 540;
  const cssScale = 200;
  const { fovPx, matrix } = computeCss3dMatrix(camInv, objWorld, fovDeg, stageH, cssScale);

  // Verify all 4 corners align with exact WebGL pinhole projection within < 0.01px
  const mv = mulMat4(camInv, objWorld);
  for (const [px, py] of [[-296, -185], [296, -185], [296, 185], [-296, 185]]) {
    const cssPt = projectCornerWithCss3d(matrix, fovPx, px, py);
    const gx = px / cssScale;
    const gy = -py / cssScale;
    const vx = mv[0] * gx + mv[4] * gy + mv[12];
    const vy = mv[1] * gx + mv[5] * gy + mv[13];
    const vz = mv[2] * gx + mv[6] * gy + mv[14];
    const expectedX = (fovPx * vx) / (-vz);
    const expectedY = (-fovPx * vy) / (-vz);
    assert.ok(Math.abs(cssPt.x - expectedX) < 1e-4, `X corner mismatch: ${cssPt.x} vs ${expectedX}`);
    assert.ok(Math.abs(cssPt.y - expectedY) < 1e-4, `Y corner mismatch: ${cssPt.y} vs ${expectedY}`);
  }

  // Verify single-video handoff never shows both devices or leaps during swap
  assert.deepEqual(computeVideoHandoff(0, 1, 0), { attachIdx: 0, opacity: 1 });
  assert.equal(computeVideoHandoff(0, 1, 0.39).opacity, 0, 'Handoff must dip to 0 before switching device');
  assert.equal(computeVideoHandoff(0, 1, 0.5).attachIdx, 1, 'Incoming device must own video after midpoint');
  assert.deepEqual(computeVideoHandoff(0, 1, 1), { attachIdx: 1, opacity: 1 });

  // Verify curved non-colliding transition arcs on both desktop and mobile
  const midIn = computeDevicePose(1, 0, 1, 0.5, 0, false, false);
  const midOut = computeDevicePose(0, 0, 1, 0.5, 0, false, false);
  assert.ok(midIn.z > midOut.z, 'Incoming Tablet must pass in front of outgoing Laptop');
  const mobPhone = computeDevicePose(2, 2, 2, 1, 0, true, false);
  const mobWing = computeDevicePose(0, 2, 2, 1, 0, true, false);
  assert.ok(mobPhone.z > 1.5 && mobPhone.scale >= 0.85 && mobPhone.z > mobWing.z + 3 && mobPhone.scale > mobWing.scale * 1.8, 'Mobile foreground phone must stay prominent');

  // Verify synchronized crossfade duration, camera dolly/breathing, preroll ETA, and recycle picker
  assert.ok(CROSSFADE_MS >= 350 && CROSSFADE_MS <= 500, `CROSSFADE_MS ${CROSSFADE_MS} out of 350..500 range`);
  const camRest = computeCameraPose(0, 0, 1, 0, 0, false, false);
  const camSweep = computeCameraPose(0, 1, 0.5, 0, 0, false, false);
  const camBreath = computeCameraPose(0, 0, 1, 0.5, 0, false, false);
  assert.ok(Number.isFinite(camSweep.z) && camSweep.z > camRest.z, 'Device sweep camera must dolly back slightly');
  assert.ok(Math.abs(camSweep.x) > 0, 'Device sweep camera must apply subtle pan anticipation');
  assert.ok(camBreath.z < camRest.z, 'Same-device crossfade must gently breathe inward');
  assert.equal(computePrerollEtaMs(1200, 1, 1900), 1200);
  assert.equal(computePrerollEtaMs(1200, 3, 1900), 5000);
  assert.equal(selectNextRecycleScholar(4, 7, new Set()), 5);
  assert.equal(selectNextRecycleScholar(4, 7, new Set([5])), 6);
  assert.equal(selectNextRecycleScholar(6, 7, new Set([0, 1, 2, 3, 4, 5, 6])), -1);
});

await test('v2.6.2-scholar-montage-manifest: local authorized MP4 montage, attribution, unresolved audit & zero YouTube runtime', async () => {
  const {
    nextScholarIndex,
    parseByteRangeHeader,
    resolveMontageSegment,
    validateLocalScholarEntry,
  } = await import('../public/js/hero-3d-math.js');

  const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/data/hero-scholars.json'), 'utf8'));
  assert.equal(manifest.sourceMode, 'local-mp4');
  assert.equal(manifest.sequenceMode, 'deterministic-sequential');
  assert.equal(manifest.montageVideo, '/media/hero-scholars-montage.mp4');
  assert.equal(manifest.montageDurationMs, 10000);
  assert.equal(manifest.crossfadeMs, 400);

  const mp4Path = path.resolve(process.cwd(), 'public/media/hero-scholars-montage.mp4');
  assert.equal(fs.existsSync(mp4Path), true, 'Missing public/media/hero-scholars-montage.mp4');
  const mp4Bytes = fs.statSync(mp4Path).size;
  assert.ok(mp4Bytes > 200_000 && mp4Bytes < 5 * 1024 * 1024, `Unexpected montage size: ${mp4Bytes}`);

  assert.equal(manifest.scholars.length, 5);
  assert.equal(manifest.scholars[0].id, 'salih-al-fawzan');
  assert.equal(manifest.scholars[4].id, 'abd-al-rahman-al-sudais');

  const seenIds = new Set();
  let expectedStart = 0;
  for (const s of manifest.scholars) {
    assert.equal(seenIds.has(s.id), false, `Duplicate scholar id ${s.id}`);
    seenIds.add(s.id);
    const v = validateLocalScholarEntry(s);
    assert.equal(v.ok, true, `${s.id} failed validation: ${v.reason}`);
    assert.equal(s.montageStartMs, expectedStart, `${s.id} montageStartMs must be contiguous`);
    expectedStart = s.montageEndMs;
  }
  assert.equal(expectedStart, manifest.montageDurationMs);

  // Two genuinely unresolved scholars must be honestly documented with reasons
  assert.equal(Array.isArray(manifest.unresolvedScholars), true);
  assert.equal(manifest.unresolvedScholars.length, 2);
  const unresolvedIds = manifest.unresolvedScholars.map((u) => u.id);
  assert.deepEqual(unresolvedIds, ['sulayman-al-ruhayli', 'salih-al-al-shaykh']);
  for (const u of manifest.unresolvedScholars) {
    assert.equal(u.status, 'unresolved');
    assert.ok(typeof u.reason === 'string' && u.reason.length > 30);
    assert.ok(Array.isArray(u.checkedSources) && u.checkedSources.length >= 5);
  }

  // Deterministic wrap-around sequence 0 -> 1 -> 2 -> 3 -> 4 -> 0
  let cur = 0;
  const seq = [cur];
  for (let i = 0; i < 5; i += 1) {
    cur = nextScholarIndex(cur, 5);
    seq.push(cur);
  }
  assert.deepEqual(seq, [0, 1, 2, 3, 4, 0]);

  // Montage segment resolver & crossfade window checks
  const s0 = resolveMontageSegment(0.1, manifest.scholars, 400);
  assert.equal(s0.index, 0);
  assert.equal(s0.inCrossfade, false);
  const sX = resolveMontageSegment(1.8, manifest.scholars, 400);
  assert.equal(sX.index, 0);
  assert.equal(sX.inCrossfade, true);
  assert.ok(Math.abs(sX.crossfadeT - 0.5) < 1e-6);
  const s1 = resolveMontageSegment(2.5, manifest.scholars, 400);
  assert.equal(s1.index, 1);
  const sEnd = resolveMontageSegment(9.8, manifest.scholars, 400);
  assert.equal(sEnd.index, 4);
  assert.equal(sEnd.inCrossfade, true);

  // RFC 9110 byte-range parser checks
  assert.deepEqual(parseByteRangeHeader('bytes=0-1023', 4096), { start: 0, end: 1023, length: 1024 });
  assert.deepEqual(parseByteRangeHeader('bytes=1000-', 4096), { start: 1000, end: 4095, length: 3096 });
  assert.deepEqual(parseByteRangeHeader('bytes=-512', 4096), { start: 3584, end: 4095, length: 512 });
  assert.equal(parseByteRangeHeader('bytes=5000-6000', 4096), null);

  // Zero Math.random() across hero showcase modules & zero YouTube API runtime in hero-devices.js
  for (const rel of ['public/js/hero-devices.js', 'public/js/hero-3d-scene.js', 'public/js/hero-3d-math.js']) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.equal(/Math\.random\s*\(/.test(src), false, `${rel} must not use Math.random()`);
  }
  const devicesSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/js/hero-devices.js'), 'utf8');
  assert.equal(devicesSrc.includes('youtube.com/iframe_api'), false, 'hero-devices.js must not load YouTube IFrame API');
  assert.equal(devicesSrc.includes('youtube-nocookie.com'), false, 'hero-devices.js must not embed youtube-nocookie.com');
  const htmlSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/index.html'), 'utf8');
  assert.equal(htmlSrc.includes('id="dv3d-montage-video"'), true, 'index.html must mount #dv3d-montage-video');
  assert.equal(htmlSrc.includes('src="/media/hero-scholars-montage.mp4"'), false, 'index.html must attach montage src lazily in JS');
});

if (!process.exitCode) {
  console.log(`\nAll ${passed} isolated unit & server tests passed.`);
}
