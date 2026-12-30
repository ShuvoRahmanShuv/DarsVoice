import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDarsVoiceServer } from '../server/index.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';
import { evaluateSegmentSafety } from '../server/safety-gate.mjs';
import { IslamicKBRetriever } from '../server/kb-retriever.mjs';
import { isLoopbackUrl, V1_LOCAL_VOICE_CATALOG } from '../server/local-tts-service.mjs';
import { SUPPORTED_VOICES } from '../server/prompts.mjs';
import { describeYouTubeError } from '../public/js/youtube-url.js';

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

const ROOT = process.cwd();

// 1. Stage 2 Expanded Knowledge Base: 200 docs, source-book identification & priority boost
await test('kb-v1: identifies lecture source book and prioritizes it over generic entries', () => {
  const kb = new IslamicKBRetriever(path.join(ROOT, 'knowledge-base'));
  assert.ok(kb.books.length >= 60, `Expected >=60 books, got ${kb.books.length}`);
  assert.ok(kb.scholars.length >= 45, `Expected >=45 scholars, got ${kb.scholars.length}`);
  assert.ok(kb.glossary.length >= 90, `Expected >=90 glossary terms, got ${kb.glossary.length}`);
  assert.ok(kb.documents.length >= 200, `Expected >=200 total KB docs, got ${kb.documents.length}`);

  const det = kb.identifySourceBook('شرح كتاب التوحيد للشيخ عبد الرزاق البدر');
  assert.equal(det.identified, true);
  assert.equal(det.book.id, 'kitab_al_tawheed');

  const unknown = kb.identifySourceBook('محاضرة عامة عن الأخلاق اليوم');
  assert.equal(unknown.identified, false);
  assert.equal(unknown.book, null);

  const hits = kb.retrieve('الأصل في الأمر الوجوب', 5, { activeBookId: 'kitab_al_tawheed' });
  assert.ok(hits.length > 0);
  assert.equal(hits[0].id, 'kitab_al_tawheed', 'Source book must be prioritized first');
});

// 2. Islamic Theological Safety Gate (all 14 critical protected terms + doctrinal reversals)
await test('safety-gate: blocks doctrinal reversal (الوجوب -> অপরাধ, العبادة -> পূজা) and passes faithful output', () => {
  const badWujub = evaluateSegmentSafety({
    arabic: 'الأصل في الأمر الوجوب كما قرر أهل العلم',
    translation: 'আদেশের মূল বিধান হলো অপরাধ যেমন আলেমগণ বলেছেন।',
    targetLanguage: 'bn',
  });
  assert.equal(badWujub.passed, false);
  assert.equal(badWujub.action, 'hold_for_review');
  assert.ok(badWujub.criticalCount >= 1);

  const badIbadah = evaluateSegmentSafety({
    arabic: 'العبادة حق الله وحده',
    translation: 'পূজা একমাত্র আল্লাহর অধিকার।',
    targetLanguage: 'bn',
  });
  assert.equal(badIbadah.passed, false);
  assert.ok(badIbadah.criticalCount >= 1);

  const goodBn = evaluateSegmentSafety({
    arabic: 'الأصل في الأمر الوجوب والتوحيد حق الله وحده',
    translation: 'আদেশের মূল বিধান হলো ওয়াজিব বা বাধ্যতামূলক, এবং তাওহীদ একমাত্র আল্লাহর অধিকার।',
    targetLanguage: 'bn',
  });
  assert.equal(goodBn.passed, true);
  assert.equal(goodBn.criticalCount, 0);

  const goodEn = evaluateSegmentSafety({
    arabic: 'الشرك أعظم الذنوب والتوحيد أصل العقيدة عند أهل السنة والجماعة',
    translation: 'Shirk is the greatest sin, and Tawheed is the foundation of Aqidah among Ahl al-Sunnah wal-Jama\'ah.',
    targetLanguage: 'en',
  });
  assert.equal(goodEn.passed, true);
  assert.equal(goodEn.criticalCount, 0);
});

// 3. Male-Only & Permissive License Guard across ENTIRE app
await test('tts-service: male-only enforcement, zero NC-restricted voices, zero female voices or WAVs', () => {
  for (const v of SUPPORTED_VOICES) {
    assert.equal(v.gender, 'male', `Non-male Gemini voice found: ${v.id}`);
    assert.equal(/^(kore|aoede|fola|leda|despina|callirrhoe|autonoe|erinome|laomedeia|achernar|pulcherrima|vindemiatrix|sulafat|zephyr)$/i.test(v.id), false, `Female Gemini voice found: ${v.id}`);
  }
  for (const v of V1_LOCAL_VOICE_CATALOG) {
    assert.equal(v.gender, 'male', `Non-male local voice found: ${v.id}`);
    assert.equal(v.publicSafe, true);
    assert.equal(/ryan|omnivoice|emma|sofia|aliya/i.test(v.id), false, `Disqualified/female voice found: ${v.id}`);
    assert.equal(/NC|NonCommercial/i.test(v.license), false, `NC license found: ${v.license}`);
  }
  const voicesDir = path.join(ROOT, 'public', 'demo', 'voices');
  if (fs.existsSync(voicesDir)) {
    for (const f of fs.readdirSync(voicesDir)) {
      assert.equal(/emma|sofia|aliya|female/i.test(f), false, `Female WAV artifact left in public/demo/voices: ${f}`);
    }
  }
  const extPopup = fs.readFileSync(path.join(ROOT, 'extension', 'popup.html'), 'utf8');
  assert.equal(/Kore|Aoede|Female/i.test(extPopup), false, 'Female voice option found in extension/popup.html');

  assert.equal(isLoopbackUrl('http://127.0.0.1:8000/v1/audio/speech'), true);
  assert.equal(isLoopbackUrl('http://localhost:8010/v1/audio/speech'), true);
  assert.equal(isLoopbackUrl('https://evil.example.com/v1/audio/speech'), false);
  assert.equal(isLoopbackUrl('http://192.168.1.50:8000/v1/audio/speech'), false);
});

// 4. V1 HTTP Endpoints (/api/kb/stats, /api/kb/inspect, /api/tts/voices, /api/sessions/recent, extension CORS)
await test('http-v1: serves V1 UI, KB inspect, TTS voices, recent sessions, and extension loopback CORS', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darsvoice-v1-'));
  const tmpLedger = path.join(tmpDir, 'quota.json');
  const testConfig = {
    rootDir: ROOT,
    publicDir: path.join(ROOT, 'public'),
    dataDir: tmpDir,
    host: '127.0.0.1',
    port: 0,
    geminiApiKey: 'TEST_ONLY_MASKED_KEY',
    translateModel: 'gemini-4-live-translate',
    apiVersion: 'v1beta',
    maxConcurrentSessions: 1,
    freeTierTpmLimit: 20000,
    tpmSafetyRatio: 0.85,
    dailySessionLimit: 10,
    dailyMinutesLimit: 60,
    ephemeralTokenTtlMinutes: 30,
  };
  const { server } = createDarsVoiceServer({
    config: testConfig,
    quotaGuard: new FreeTierQuotaGuard(testConfig, tmpLedger),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Check new static V1 assets
    for (const p of ['/', '/assets/logo.svg', '/js/theme-init.js', '/styles.css', '/js/app.js']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
    }

    // Check extension origin CORS support on bootstrap
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop');
    const boot = await bootRes.json();
    assert.equal(boot.version, '2.5.0');
    assert.equal(boot.maleOnly, true);
    assert.ok(boot.kbStats.totalDocuments >= 200);

    // Check /dars-room route and /api/diagnostics
    const roomRes = await fetch(`${baseUrl}/dars-room`);
    assert.equal(roomRes.status, 200);
    const diagPost = await fetch(`${baseUrl}/api/diagnostics/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
      body: JSON.stringify({ type: 'capture_started', detail: 'Test event' }),
    });
    assert.equal(diagPost.status, 200);
    const diagGet = await fetch(`${baseUrl}/api/diagnostics`);
    assert.equal(diagGet.status, 200);
    const diagJson = await diagGet.json();
    assert.ok(diagJson.events.length >= 1);

    // Check /api/demo/catalog & HTTP 206 Range seeking when local demo WAV is present
    const demoRes = await fetch(`${baseUrl}/api/demo/catalog`);
    assert.equal(demoRes.status, 200);
    const demoData = await demoRes.json();
    assert.ok(demoData.id);
    if (fs.existsSync(path.join(ROOT, 'public', 'demo', 'demo_arabic_tawheed.wav'))) {
      assert.equal(demoData.originalAudioUrl, '/demo/demo_arabic_tawheed.wav');
      assert.ok(demoData.englishTracks.length >= 1);
      assert.ok(demoData.bengaliTracks.length >= 1);

      const rangeRes = await fetch(`${baseUrl}/demo/demo_arabic_tawheed.wav`, {
        headers: { Range: 'bytes=0-1023' },
      });
      assert.equal(rangeRes.status, 206, 'WAV static route must support HTTP 206 Range seeking');
      assert.equal((await rangeRes.arrayBuffer()).byteLength, 1024);
    }

    // Check /api/test-mode/local-pipeline
    const testPipeRes = await fetch(`${baseUrl}/api/test-mode/local-pipeline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
      body: JSON.stringify({ targetLanguage: 'bn' }),
    });
    assert.equal(testPipeRes.status, 200);
    const testPipeData = await testPipeRes.json();
    assert.equal(testPipeData.safety.passed, true);
    assert.ok(testPipeData.kbHits.length >= 1);

    // Check /api/tts/voices (CI lacks .venv-tts and gitignored WAVs, so check catalog unconditionally)
    assert.ok(V1_LOCAL_VOICE_CATALOG.length >= 8, `Expected >=8 catalog voices, got ${V1_LOCAL_VOICE_CATALOG.length}`);
    const voicesRes = await fetch(`${baseUrl}/api/tts/voices`);
    assert.equal(voicesRes.status, 200);
    const voicesData = await voicesRes.json();
    assert.equal(voicesData.maleOnly, true);
    assert.ok(Array.isArray(voicesData.voices));
    const hasBundledVoices = fs.existsSync(path.join(ROOT, 'public', 'demo', 'voices', 'kokoro_en_george.wav'));
    if (voicesData.localWorkerAvailable || hasBundledVoices) {
      assert.ok(voicesData.voices.length >= 8, `Expected >=8 available voices locally, got ${voicesData.voices.length}`);
    }

    // Check /api/kb/inspect backward-compatible Arabic + new v2.4 BN->EN and EN->BN retrieval
    const inspectBnRes = await fetch(`${baseUrl}/api/kb/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
      body: JSON.stringify({
        sourceText: 'তাওহীদ ও শিরক সম্পর্কে শাইখ ইবনু তাইমিয়্যাহ এবং WebSocket caching নিয়ে আলোচনা',
        sourceLanguage: 'bn',
        translation: 'Tawheed and Shirk discussed by Ibn Taymiyyah with WebSocket caching',
        targetLanguage: 'en',
      }),
    });
    assert.equal(inspectBnRes.status, 200);
    const inspectBnData = await inspectBnRes.json();
    assert.ok(inspectBnData.references.length >= 3, `Expected >=3 BN->EN KB hits, got ${inspectBnData.references.length}`);
    assert.equal(inspectBnData.safety.passed, true);

    const inspectRes = await fetch(`${baseUrl}/api/kb/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
      body: JSON.stringify({
        arabic: 'شرح كتاب التوحيد: الأصل في الأمر الوجوب',
        translation: 'আদেশের মূল বিধান হলো অপরাধ।',
        targetLanguage: 'bn',
      }),
    });
    assert.equal(inspectRes.status, 200);
    const inspectData = await inspectRes.json();
    assert.equal(inspectData.sourceBook.identified, true);
    assert.equal(inspectData.sourceBook.id, 'kitab_al_tawheed');
    assert.equal(inspectData.safety.passed, false);

    // Check /api/sessions/recent persistence
    const saveSess = await fetch(`${baseUrl}/api/sessions/recent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
      body: JSON.stringify({
        videoId: 'AbCdEfGhIjK',
        url: 'https://www.youtube.com/watch?v=AbCdEfGhIjK',
        title: 'Kitab al-Tawheed Lesson 1',
        targetLanguage: 'bn',
      }),
    });
    assert.equal(saveSess.status, 200);
    const saved = await saveSess.json();
    assert.equal(saved.sessions.length, 1);
    assert.equal(saved.sessions[0].videoId, 'AbCdEfGhIjK');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 5. Chrome / Edge Manifest V3 Extension Structural Verification
await test('extension-mv3: valid manifest v3, real PNG icons with exact dimensions, zero inline scripts', () => {
  const extDir = path.join(ROOT, 'extension');
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.action?.default_popup);
  assert.ok(manifest.background?.service_worker);
  assert.ok(manifest.permissions.includes('tabCapture'));
  assert.ok(manifest.permissions.includes('offscreen'));
  assert.ok(manifest.permissions.includes('tabs'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.host_permissions.includes('<all_urls>'), false);

  // Verify every declared PNG icon exists and has exact IHDR pixel dimensions
  for (const [sizeStr, relPath] of Object.entries(manifest.icons)) {
    const full = path.join(extDir, relPath);
    assert.ok(fs.existsSync(full), `Missing extension icon ${relPath}`);
    const buf = fs.readFileSync(full);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${relPath} is not a valid PNG`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, Number(sizeStr), `Width mismatch for ${relPath}`);
    assert.equal(height, Number(sizeStr), `Height mismatch for ${relPath}`);
  }

  // Verify popup.html and offscreen.html have zero inline scripts or inline onclick handlers
  for (const htmlFile of ['popup.html', 'offscreen.html']) {
    const src = fs.readFileSync(path.join(extDir, htmlFile), 'utf8');
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(src), false, `Inline <script> found in ${htmlFile}`);
    assert.equal(/\son\w+\s*=/i.test(src), false, `Inline event handler found in ${htmlFile}`);
  }

  // Verify offscreen.js does NOT call restricted chrome.* APIs
  const offJs = fs.readFileSync(path.join(extDir, 'offscreen.js'), 'utf8');
  for (const forbidden of ['chrome.tabs', 'chrome.action', 'chrome.downloads', 'chrome.storage']) {
    assert.equal(offJs.includes(forbidden), false, `Forbidden API ${forbidden} in offscreen.js`);
  }
});

// 6. V1.1 Zero Rickroll Audit, YouTube Embed Error Mapping & One-Click Launchers
await test('v1.1-repair: zero Rickroll video IDs in app code, clean YouTube error codes, and Start/Stop launchers exist', () => {
  const forbiddenId = ['dQw4', 'w9Wg', 'XcQ'].join('');
  for (const rel of [
    'public/index.html',
    'public/dars-room.html',
    'public/player.html',
    'public/js/home.js',
    'public/js/dars-room.js',
    'public/js/youtube-url.js',
    'public/js/player-page.js',
    'server/index.mjs',
    'server/modular-service.mjs',
    'scripts/test-unit.mjs',
    'scripts/test-v1-features.mjs',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(content.includes(forbiddenId), false, `Forbidden Rickroll ID found in ${rel}`);
  }

  const err150 = describeYouTubeError(150, 'https://www.youtube.com/watch?v=AbCdEfGhIjK');
  assert.equal(err150.allowTabFallback, true);
  assert.ok(err150.title.toLowerCase().includes('embedding'));

  const err153 = describeYouTubeError(153);
  assert.equal(err153.allowTabFallback, true);

  assert.ok(fs.existsSync(path.join(ROOT, 'Start-DarsVoice.bat')));
  assert.ok(fs.existsSync(path.join(ROOT, 'Stop-DarsVoice.bat')));
});

// 7. DarsVoice 2.3 Brand Assets, Direct Download Endpoint, Companion 16:9 Ratio & Static OG Metadata
await test('v2.3-brand-og-download: exact OG image 1200x630, valid icons, static OG tags, direct APK endpoint, 16:9 companion, zero QR', () => {
  const checkPng = (rel, expectedW, expectedH) => {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} invalid PNG header`);
    assert.equal(buf.readUInt32BE(16), expectedW, `${rel} width mismatch`);
    assert.equal(buf.readUInt32BE(20), expectedH, `${rel} height mismatch`);
  };
  checkPng('public/assets/darsvoice-og-v23.png', 1200, 630);
  checkPng('public/assets/icon-192.png', 192, 192);
  checkPng('public/assets/icon-512.png', 512, 512);
  const ico = fs.readFileSync(path.join(ROOT, 'public', 'assets', 'darsvoice.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 3, 'Expected multi-size ICO');

  for (const [rel, expectedCanonical] of [
    ['public/index.html', 'https://darsvoice.pages.dev/'],
    ['public/dars-room.html', 'https://darsvoice.pages.dev/dars-room'],
  ]) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(html.includes(`rel="canonical" href="${expectedCanonical}"`), `${rel} missing canonical`);
    for (const tag of [
      'property="og:title"',
      'property="og:type"',
      `property="og:url" content="${expectedCanonical}"`,
      'property="og:description"',
      'property="og:image" content="https://darsvoice.pages.dev/assets/darsvoice-og-v23.png"',
      'property="og:image:secure_url" content="https://darsvoice.pages.dev/assets/darsvoice-og-v23.png"',
      'property="og:image:type" content="image/png"',
      'property="og:image:width" content="1200"',
      'property="og:image:height" content="630"',
      'property="og:site_name" content="DarsVoice"',
      'name="twitter:card" content="summary_large_image"',
      'name="twitter:image" content="https://darsvoice.pages.dev/assets/darsvoice-og-v23.png"',
    ]) {
      assert.ok(html.includes(tag), `${rel} missing static meta tag: ${tag}`);
    }
    assert.ok(
      html.includes('href="https://darsvoice-api.bayan-studio.workers.dev/download/android"'),
      `${rel} must use Worker streaming Android APK endpoint`
    );
    assert.equal(/bkash-qr|qr-code|my-qr/i.test(html), false, `${rel} must not contain bKash QR references`);
  }

  const playerHtml = fs.readFileSync(path.join(ROOT, 'public', 'player.html'), 'utf8');
  assert.ok(
    /<div\s+class="yt-embed-box">\s*<div\s+id="yt-player"><\/div>\s*<\/div>/m.test(playerHtml),
    'player.html must wrap #yt-player inside .yt-embed-box so YT iframe replacement preserves 16:9 box'
  );
  const css = fs.readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');
  assert.ok(/\.yt-embed-box\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/s.test(css), 'styles.css missing .yt-embed-box 16/9 rule');

  const worker = fs.readFileSync(path.join(ROOT, 'worker', 'src', 'index.mjs'), 'utf8');
  assert.ok(worker.includes("'/download/android'"), 'worker missing /download/android allowlist');
  assert.equal(/download[\s\S]{0,1200}\.arrayBuffer\(\)/.test(worker), false, 'worker download handler must stream, never arrayBuffer()');
  assert.ok(worker.includes('KB_TERMINOLOGY_BN_EN'), 'worker must consume KB_TERMINOLOGY_BN_EN');
  const bundle = fs.readFileSync(path.join(ROOT, 'worker', 'src', 'kb-bundle.mjs'), 'utf8');
  assert.ok(bundle.includes('export const KB_TERMINOLOGY_BN_EN'), 'kb-bundle.mjs missing KB_TERMINOLOGY_BN_EN');
});

if (!process.exitCode) {
  console.log(`\nAll ${passed} DarsVoice V1 integration & extension tests passed.`);
}
