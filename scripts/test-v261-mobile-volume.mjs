/**
 * DarsVoice v2.6.1 — Automated Mobile Original-Arabic Volume Regression Test.
 *
 * Drives headless Chrome or Edge in 390×844 mobile emulation against a local
 * DarsVoice server (in-memory DB, zero Gemini calls). Verifies the full range
 * [0, 1, 2, 5, 8, 10, 25, 50, 75, 100] before and during an active simulated
 * inline YouTube + translation session:
 *   - slider DOM value
 *   - visible <output id="original-volume-val">
 *   - aria-valuetext
 *   - mute/unmute button state + aria-pressed + exact restore
 *   - YouTube player setVolume(pct) & mute()/unMute() sync
 *   - session persistence across target language & mode switches
 *   - complete independence from Translated Voice volume
 *
 * Usage:
 *   node scripts/test-v261-mobile-volume.mjs --browser chrome
 *   node scripts/test-v261-mobile-volume.mjs --browser edge
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createDarsVoiceServer } from '../server/index.mjs';
import { LocalAccountStore } from '../server/account-store.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';

function argVal(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const BROWSER_KIND = argVal('--browser', 'chrome').toLowerCase();
const BROWSER_BIN =
  BROWSER_KIND === 'edge'
    ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-A245F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const REQUIRED_PERCENTS = [0, 1, 2, 5, 8, 10, 25, 50, 75, 100];

async function waitForCdp(cdpPort) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const page = list.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`CDP endpoint on port ${cdpPort} did not start.`);
}

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
  });
  return {
    ready,
    send(method, params = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      try { ws.close(); } catch {}
    },
  };
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(`Browser JS exception: ${JSON.stringify(res.exceptionDetails)}`);
  }
  return res.result?.value;
}

async function closeBrowserSafely(proc, cdp) {
  try {
    await Promise.race([cdp.send('Browser.close').catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  } catch {}
  try { cdp.close(); } catch {}
  if (proc.exitCode === null) {
    await new Promise((r) => {
      const t = setTimeout(r, 3500);
      proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }
  if (proc.exitCode === null && proc.pid) {
    try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-vol-'));
  const userDataDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(userDataDir, { recursive: true });

  const cfg = {
    rootDir: path.resolve('.'),
    host: '127.0.0.1',
    port: 0,
    geminiApiKey: 'test-no-live-calls',
    liveModel: 'gemini-4-live-translate',
    modularModel: 'gemini-3.5-flash-lite',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    maxConcurrentSessions: 2,
    maxSessionsPerDay: 40,
    maxMinutesPerDay: 180,
    maxTpmPerSession: 40000,
    ephemeralTtlMinutes: 30,
    publicDir: path.resolve('public'),
    dataDir: tmpDir,
  };
  const accountStore = new LocalAccountStore({ dbPath: ':memory:', migrationsDir: path.resolve('worker/migrations') });
  const { server } = createDarsVoiceServer({ config: cfg, quotaGuard: new FreeTierQuotaGuard(cfg, path.join(tmpDir, 'quota.json')), accountStore });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const cdpPort = 9500 + Math.floor(Math.random() * 400);

  const proc = spawn(BROWSER_BIN, [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-features=msEdgeEnableFRE',
    '--window-size=390,844',
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    const wsUrl = await waitForCdp(cdpPort);
    cdp = createCdpClient(wsUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Network.setUserAgentOverride', { userAgent: ANDROID_UA });

    // Inject mock YT.Player BEFORE navigating so we measure exact player setVolume/mute/unMute calls
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__dvYtMock = { volume: 100, muted: false, log: [] };
        window.YT = {
          PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
          Player: function(_id, opts) {
            this.setVolume = (v) => { window.__dvYtMock.volume = v; window.__dvYtMock.log.push(['setVolume', v]); };
            this.getVolume = () => window.__dvYtMock.volume;
            this.mute = () => { window.__dvYtMock.muted = true; window.__dvYtMock.log.push(['mute']); };
            this.unMute = () => { window.__dvYtMock.muted = false; window.__dvYtMock.log.push(['unMute']); };
            this.isMuted = () => window.__dvYtMock.muted;
            this.cueVideoById = () => {};
            this.pauseVideo = () => {};
            this.getVideoData = () => ({ title: 'Synthetic Haramain Test Lecture' });
            setTimeout(() => opts?.events?.onReady?.({ target: this }), 80);
          }
        };
      `,
    });

    await cdp.send('Page.navigate', { url: `${baseUrl}/dars-room` });
    for (let i = 0; i < 30; i += 1) {
      const ok = await evalJs(cdp, `Boolean(document.getElementById('original-volume') && window.__darsvoiceVolumeDebug)`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    // 1. Test full 0..100% range BEFORE loading lecture
    for (const pct of REQUIRED_PERCENTS) {
      const dbg = await evalJs(cdp, `(() => {
        const s = document.getElementById('original-volume');
        s.value = '${pct}';
        s.dispatchEvent(new Event('input', { bubbles: true }));
        s.dispatchEvent(new Event('change', { bubbles: true }));
        return {
          ...window.__darsvoiceVolumeDebug,
          aria: s.getAttribute('aria-valuetext'),
          heightPx: Math.round(s.getBoundingClientRect().height),
        };
      })()`);
      assert.equal(dbg.sliderPct, pct, `Pre-load slider mismatch at ${pct}%`);
      assert.equal(dbg.storedPct, pct, `Pre-load stored mismatch at ${pct}%`);
      assert.equal(dbg.displayText, `${pct}%`, `Pre-load label mismatch at ${pct}%`);
      assert.equal(dbg.aria, `${pct} percent`, `Pre-load aria mismatch at ${pct}%`);
      assert.equal(dbg.origMutedAria, pct === 0, `Pre-load mute aria mismatch at ${pct}%`);
      assert.ok(dbg.heightPx >= 36, `Expected generous touch height >= 36px, got ${dbg.heightPx}px`);
    }
    console.log(`PASS  [${BROWSER_KIND}] pre-load full range 0,1,2,5,8,10,25,50,75,100% & touch height`);

    // 2. Load lecture at 2% and verify YT player receives 2% (unmuted) — NOT reset or clamped to 8%!
    await evalJs(cdp, `(() => {
      const s = document.getElementById('original-volume');
      s.value = '2';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      const inp = document.getElementById('yt-url-input');
      inp.value = 'https://www.youtube.com/watch?v=VRnMrS18spU';
      document.getElementById('yt-url-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 350));

    const postLoad = await evalJs(cdp, `({ dbg: window.__darsvoiceVolumeDebug, yt: window.__dvYtMock })`);
    assert.equal(postLoad.dbg.storedPct, 2, 'Loading lecture must preserve 2%');
    assert.equal(postLoad.yt.volume, 2, `YT player must sync to 2%, got ${postLoad.yt.volume}`);
    assert.equal(postLoad.yt.muted, false, 'YT player must stay unmuted at 2%');
    console.log(`PASS  [${BROWSER_KIND}] lecture load preserves 2% and syncs YT player`);

    // 3. Test full range again WITH active YT player loaded (simulating active watching & translation)
    // Also set Translated Voice to 82% to prove total independence.
    await evalJs(cdp, `(() => {
      const t = document.getElementById('translated-volume');
      t.value = '82';
      t.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

    for (const pct of REQUIRED_PERCENTS) {
      const res = await evalJs(cdp, `(() => {
        const s = document.getElementById('original-volume');
        s.value = '${pct}';
        s.dispatchEvent(new Event('input', { bubbles: true }));
        s.dispatchEvent(new Event('change', { bubbles: true }));
        return { dbg: window.__darsvoiceVolumeDebug, yt: { volume: window.__dvYtMock.volume, muted: window.__dvYtMock.muted } };
      })()`);
      assert.equal(res.dbg.sliderPct, pct, `Active slider mismatch at ${pct}%`);
      assert.equal(res.dbg.displayText, `${pct}%`, `Active display mismatch at ${pct}%`);
      assert.equal(res.yt.volume, pct, `YT player volume mismatch at ${pct}%`);
      assert.equal(res.yt.muted, pct === 0, `YT player mute mismatch at ${pct}%`);
      assert.equal(res.dbg.translatedPct, 82, 'Translated Voice must remain independent at 82%');
    }
    console.log(`PASS  [${BROWSER_KIND}] active-player full range 0,1,2,5,8,10,25,50,75,100% + YT mute/unmute + independence`);

    // 4. Verify Mute/Unmute restores exact 1% and 2% (never jumps to 5% or 8%)
    const restoreCheck = await evalJs(cdp, `(() => {
      const s = document.getElementById('original-volume');
      const m = document.getElementById('mute-original-btn');
      s.value = '1';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      m.click();
      const afterMute = { ...window.__darsvoiceVolumeDebug, ytMuted: window.__dvYtMock.muted, ytVol: window.__dvYtMock.volume };
      m.click();
      const afterUnmute = { ...window.__darsvoiceVolumeDebug, ytMuted: window.__dvYtMock.muted, ytVol: window.__dvYtMock.volume };
      return { afterMute, afterUnmute };
    })()`);
    assert.equal(restoreCheck.afterMute.storedPct, 0);
    assert.equal(restoreCheck.afterMute.ytMuted, true);
    assert.equal(restoreCheck.afterUnmute.storedPct, 1);
    assert.equal(restoreCheck.afterUnmute.ytMuted, false);
    assert.equal(restoreCheck.afterUnmute.ytVol, 1);

    // 5. Verify switching target language (en -> bn) & translation mode preserves 1%
    const afterSwitch = await evalJs(cdp, `(() => {
      const langSel = document.getElementById('target-language');
      if (langSel) { langSel.value = 'bn'; langSel.dispatchEvent(new Event('change', { bubbles: true })); }
      const modRadio = document.querySelector('input[name="translation-mode"][value="modular-studio"]');
      if (modRadio) { modRadio.checked = true; modRadio.dispatchEvent(new Event('change', { bubbles: true })); }
      return window.__darsvoiceVolumeDebug;
    })()`);
    assert.equal(afterSwitch.storedPct, 1, 'Language/mode switch must preserve 1%');
    assert.equal(afterSwitch.translatedPct, 82, 'Language/mode switch must preserve translated volume');
    console.log(`PASS  [${BROWSER_KIND}] mute/unmute restores exact 1% & persists across language/mode switches`);

    // 6. Verify reload persistence via sessionStorage
    await cdp.send('Page.navigate', { url: `${baseUrl}/dars-room` });
    for (let i = 0; i < 30; i += 1) {
      const ok = await evalJs(cdp, `Boolean(window.__darsvoiceVolumeDebug)`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const afterReload = await evalJs(cdp, `window.__darsvoiceVolumeDebug`);
    assert.equal(afterReload.storedPct, 1, 'Reload within session must preserve 1%');
    assert.equal(afterReload.displayText, '1%');
    console.log(`PASS  [${BROWSER_KIND}] sessionStorage reload persistence at 1%`);
    console.log(`\nALL MOBILE VOLUME REGRESSION CHECKS PASSED (${BROWSER_KIND}, 390x844).`);
  } finally {
    if (cdp) await closeBrowserSafely(proc, cdp);
    server.close();
    accountStore.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
