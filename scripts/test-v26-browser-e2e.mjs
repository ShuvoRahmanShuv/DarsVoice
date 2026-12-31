/**
 * DarsVoice v2.6 — Real-Browser E2E Matrix (Chrome, Edge, Mobile UA).
 *
 * Verifies /tutorials, /help, /privacy, and /dars-room (History, Bookmarks,
 * Segment Jump, Honest SRT Enable/Disable, Cascade Delete, Theme Toggle, and
 * zero mobile horizontal overflow) with clean Windows process teardown.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

function argVal(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const TARGET = argVal('--target', 'https://darsvoice-staging.pages.dev');
const BROWSER_KIND = argVal('--browser', 'chrome').toLowerCase();
const MOBILE_UA = process.argv.includes('--mobile-ua');

const BROWSER_BIN = BROWSER_KIND === 'edge'
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-A245F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function waitForCdp(cdpPort) {
  for (let i = 0; i < 60; i += 1) {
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
  throw new Error('CDP did not start');
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params?.exceptionDetails?.text || 'exception');
    }
  });
  return {
    ready,
    consoleErrors,
    pageErrors,
    send(method, params = {}) {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((res, rej) => pending.set(id, { res, rej }));
    },
    async eval(expr) {
      const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`Eval error: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ''}`);
      return r.result?.value;
    },
    close() {
      try { ws.close(); } catch {}
    },
  };
}

async function shutdownBrowser(proc, cdp, profileDir) {
  try { await cdp.send('Browser.close'); } catch {}
  cdp.close();
  await new Promise((res) => {
    if (proc.exitCode !== null) return res();
    const timer = setTimeout(() => {
      try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
      res();
    }, 3000);
    proc.once('exit', () => { clearTimeout(timer); res(); });
  });
  for (let i = 0; i < 6; i += 1) {
    try { fs.rmSync(profileDir, { recursive: true, force: true }); return; } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

async function waitFor(cdp, expr, label, timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await cdp.eval(expr);
    if (val) return val;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function run() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-v26-e2e-'));
  const cdpPort = 9300 + Math.floor(Math.random() * 500);
  const args = [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-features=msEdgeEnableFRE',
    MOBILE_UA ? '--window-size=390,844' : '--window-size=1280,860',
    'about:blank',
  ];
  const proc = spawn(BROWSER_BIN, args, { stdio: 'ignore' });
  const wsUrl = await waitForCdp(cdpPort);
  const cdp = createCdp(wsUrl);
  await cdp.ready;

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    if (MOBILE_UA) {
      await cdp.send('Network.setUserAgentOverride', { userAgent: ANDROID_UA });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    }

    // 1. Tutorials page
    await cdp.send('Page.navigate', { url: `${TARGET}/tutorials` });
    await waitFor(cdp, "document.querySelectorAll('#tutorial-list .tutorial-card').length >= 6", 'tutorial cards');
    const tutCheck = await cdp.eval(`(() => {
      const pending = document.body.innerText.includes('Official Video Pending Publication');
      const search = document.getElementById('tutorial-search');
      search.value = 'SRT';
      search.dispatchEvent(new Event('input'));
      const filteredCount = document.querySelectorAll('#tutorial-list .tutorial-card').length;
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      return { pending, filteredCount, overflow };
    })()`);
    assert.equal(tutCheck.pending, true, 'Tutorials must honestly display pending publication');
    assert.ok(tutCheck.filteredCount >= 1 && tutCheck.filteredCount <= 4, `SRT filter gave ${tutCheck.filteredCount}`);
    assert.equal(tutCheck.overflow, false, 'Tutorials horizontal overflow detected');
    console.log(`PASS  [${BROWSER_KIND}${MOBILE_UA ? ':mobile' : ''}] /tutorials (pending notice, search=${tutCheck.filteredCount}, overflow=false)`);

    // 2. Help Centre page
    await cdp.send('Page.navigate', { url: `${TARGET}/help` });
    await waitFor(cdp, "document.querySelectorAll('#help-categories .help-cat-btn').length === 11", 'help categories');
    const helpCheck = await cdp.eval(`(() => {
      const s = document.getElementById('help-search');
      s.value = 'TIMING_DATA_UNAVAILABLE';
      s.dispatchEvent(new Event('input'));
      const hits = document.querySelectorAll('#help-article-list .help-article-chip').length;
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      return { hits, overflow, readerHas422: document.getElementById('help-article-reader').innerText.includes('422') };
    })()`);
    assert.ok(helpCheck.hits >= 1);
    assert.equal(helpCheck.readerHas422, true);
    assert.equal(helpCheck.overflow, false, 'Help horizontal overflow detected');
    console.log(`PASS  [${BROWSER_KIND}${MOBILE_UA ? ':mobile' : ''}] /help (10 categories, search hits=${helpCheck.hits}, overflow=false)`);

    // 3. Privacy page
    await cdp.send('Page.navigate', { url: `${TARGET}/privacy` });
    await waitFor(cdp, "document.readyState === 'complete'", 'privacy load');
    const privOk = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      return txt.includes('Transcript history') && txt.includes('30-day') && txt.includes('zero data retention') && txt.includes('DELETE /api/account');
    })()`);
    assert.equal(privOk, true, 'Privacy policy missing v2.6 disclosures');
    console.log(`PASS  [${BROWSER_KIND}${MOBILE_UA ? ':mobile' : ''}] /privacy (v2.6 disclosures verified)`);

    // 4. Dars Room History, Bookmarks, Honest SRT & Cascade Delete
    await cdp.send('Page.navigate', { url: `${TARGET}/dars-room?tab=history` });
    await waitFor(cdp, "document.getElementById('account-trigger-label') && document.getElementById('panel-history') && !document.getElementById('panel-history').hidden", 'dars room history tab');
    // Wait for guest provisioning to finish
    await waitFor(cdp, "document.getElementById('history-storage-pill').textContent.includes('/')", 'guest history pill');

    const e2eFlow = await cdp.eval(`(async () => {
      const boot = await (await fetch('/api/bootstrap', { credentials: 'include' })).json();
      const csrf = boot.csrfToken;
      const tTimedRes = await fetch('/api/transcripts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({
          title: 'Browser E2E Timed Lesson',
          sourceLanguage: 'ar',
          targetLanguage: 'bn',
          translationMode: 'modular-studio',
          segments: [
            { startMs: 0, endMs: 4000, sourceText: 'التوحيد حق الله', translatedText: 'তাওহীদ আল্লাহর অধিকার।', timingVerified: true },
            { startMs: 4000, endMs: 8000, sourceText: 'والشرك أعظم الذنوب', translatedText: 'শিরক সবচেয়ে বড় গুনাহ।', timingVerified: true }
          ]
        })
      });
      const tTimed = await tTimedRes.json();

      const tUntimedRes = await fetch('/api/transcripts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({
          title: 'Browser E2E Untimed Lesson',
          sourceLanguage: 'ar',
          targetLanguage: 'en',
          translationMode: 'direct-live',
          sourceTranscript: 'العقيدة',
          translatedTranscript: 'Aqidah lesson without timestamps.'
        })
      });
      const tUntimed = await tUntimedRes.json();

      // Create segment bookmark
      await fetch('/api/bookmarks', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({
          transcriptId: tTimed.transcript.id,
          segmentId: tTimed.segments[1].id,
          bookmarkKind: 'segment',
          title: 'E2E Shirk Segment Pin',
          timestampMs: 4000
        })
      });

      // Refresh History tab & verify buttons
      document.getElementById('history-refresh-btn').click();
      await new Promise((r) => setTimeout(r, 700));
      const timedBtn = document.querySelector(\`[data-transcript-id="\${tTimed.transcript.id}"]\`);
      timedBtn.click();
      await new Promise((r) => setTimeout(r, 700));
      const timedSrtEnabled = Array.from(document.querySelectorAll('#history-detail-pane button'))
        .find((b) => b.textContent.includes('Export BN .srt'))?.disabled === false;

      const untimedBtn = document.querySelector(\`[data-transcript-id="\${tUntimed.transcript.id}"]\`);
      untimedBtn.click();
      await new Promise((r) => setTimeout(r, 700));
      const untimedSrtDisabled = Array.from(document.querySelectorAll('#history-detail-pane button'))
        .find((b) => b.textContent.includes('Export EN .srt'))?.disabled === true;

      // Switch to Bookmarks tab and jump back to segment
      document.querySelector('[data-studio-tab="bookmarks"]').click();
      await new Promise((r) => setTimeout(r, 700));
      const hasBmCard = document.getElementById('bookmarks-list').innerText.includes('E2E Shirk Segment Pin');
      const jumpBtn = Array.from(document.querySelectorAll('#bookmarks-list button'))
        .find((b) => b.textContent.includes('Jump to Segment'));
      jumpBtn.click();
      await new Promise((r) => setTimeout(r, 800));
      const highlighted = document.querySelectorAll('.segment-card.is-highlighted').length === 1;

      // Light theme toggle smoke check
      document.getElementById('theme-toggle-btn').click();
      const lightOk = document.querySelector('meta[name="color-scheme"]').content === 'light';
      document.getElementById('theme-toggle-btn').click();
      document.getElementById('theme-toggle-btn').click();

      // Guest-only account dialog check (hides broken Google Sign-In button when unconfigured)
      document.getElementById('account-trigger').click();
      await new Promise((r) => setTimeout(r, 350));
      const googleBtn = document.getElementById('account-google-signin-btn');
      const googleNotice = document.getElementById('account-status-msg')?.textContent || '';
      const guestOnlyUiOk = googleBtn?.hidden === true && /temporarily unavailable/i.test(googleNotice);
      document.getElementById('account-dlg-close-btn')?.click();

      // Cleanup synthetic test records via API (cascade wipes bookmarks too)
      const delAll = await fetch('/api/transcripts', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({ confirm: 'DELETE_ALL_HISTORY' })
      });
      const delBody = await delAll.json();
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;

      return { timedSrtEnabled, untimedSrtDisabled, hasBmCard, highlighted, lightOk, guestOnlyUiOk, delTranscripts: delBody.deletedTranscripts, delBookmarks: delBody.deletedBookmarks, overflow };
    })()`);

    assert.equal(e2eFlow.timedSrtEnabled, true, 'Timed transcript SRT button must be enabled');
    assert.equal(e2eFlow.untimedSrtDisabled, true, 'Untimed transcript SRT button must be disabled');
    assert.equal(e2eFlow.hasBmCard, true, 'Bookmark card must render in Bookmarks tab');
    assert.equal(e2eFlow.highlighted, true, 'Jump to Segment must highlight target segment');
    assert.equal(e2eFlow.lightOk, true, 'Light theme toggle must switch color-scheme');
    assert.equal(e2eFlow.guestOnlyUiOk, true, 'Guest-only mode must hide Google Sign-In button and show honest notice');
    assert.equal(e2eFlow.delTranscripts, 2, 'Cleanup should delete both transcripts');
    assert.equal(e2eFlow.delBookmarks, 1, 'Cleanup should cascade delete bookmark');
    assert.equal(e2eFlow.overflow, false, 'Dars Room horizontal overflow detected');
    console.log(`PASS  [${BROWSER_KIND}${MOBILE_UA ? ':mobile' : ''}] /dars-room v2.6 E2E (timedSRT=on, untimedSRT=off, jump=ok, theme=ok, cleanup=2/1, overflow=false)`);

    // Filter out benign YouTube/font offline noise only if any? No — assert strictly 0!
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join(' | ')}`);
    assert.equal(cdp.pageErrors.length, 0, `Page errors: ${cdp.pageErrors.join(' | ')}`);
    console.log(`PASS  [${BROWSER_KIND}${MOBILE_UA ? ':mobile' : ''}] 0 console errors, 0 page errors`);
  } finally {
    await shutdownBrowser(proc, cdp, profileDir);
  }
}

run().catch((err) => {
  console.error('BROWSER E2E FAILED:', err);
  process.exit(1);
});
