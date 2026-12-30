/**
 * DarsVoice v2.5 — Real-Browser E2E & Guest Persistence Verification Suite.
 *
 * Drives headless Chrome or Edge via CDP against either:
 *   --target local                           (in-memory Node server on 127.0.0.1)
 *   --target https://darsvoice-staging.pages.dev (real Cloudflare Pages + Service Binding + D1!)
 *
 * Flags:
 *   --browser chrome|edge   (default: chrome)
 *   --mobile-ua             (Android Chrome UA + 390x844 viewport)
 *
 * Windows EPERM fix: closes CDP browser gracefully, waits for exit (falling back to
 * `taskkill /PID <pid> /T /F`), then removes temp profile dir with bounded retries.
 * Never prints raw session cookie values or secrets.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDarsVoiceServer } from '../server/index.mjs';
import { LocalAccountStore } from '../server/account-store.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function argVal(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const TARGET = argVal('--target', 'local');
const BROWSER_KIND = argVal('--browser', 'chrome').toLowerCase();
const MOBILE_UA = process.argv.includes('--mobile-ua');
const IS_LOCAL = TARGET === 'local';

const BROWSER_BIN = BROWSER_KIND === 'edge'
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

if (!fs.existsSync(BROWSER_BIN)) {
  throw new Error(`Browser binary not found: ${BROWSER_BIN}`);
}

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
  throw new Error(`CDP endpoint on port ${cdpPort} did not start.`);
}

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const events = [];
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
    } else if (msg.method) {
      events.push(msg);
    }
  });
  return {
    ready,
    events,
    send(method, params = {}) {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((res, rej) => pending.set(id, { res, rej }));
    },
    close() {
      try { ws.close(); } catch {}
    },
  };
}

async function launchBrowser(userDataDir, cdpPort) {
  const args = [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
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
  const cdp = createCdpClient(wsUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  if (MOBILE_UA) {
    await cdp.send('Network.setUserAgentOverride', { userAgent: ANDROID_UA });
  }
  return { proc, cdp };
}

async function closeBrowserSafely(proc, cdp) {
  try {
    await Promise.race([
      cdp.send('Browser.close').catch(() => {}),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } catch {}
  try { cdp.close(); } catch {}

  if (proc.exitCode === null) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 4000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  if (proc.exitCode === null && proc.pid) {
    try {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function removeDirSafely(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  for (let i = 0; i < 12; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
      return;
    } catch (err) {
      if (i === 11) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-e2e-'));
  const userDataDir = path.join(tmpDir, 'browser-profile');
  fs.mkdirSync(userDataDir, { recursive: true });

  let localServer = null;
  let localStore = null;
  let baseUrl = TARGET.replace(/\/+$/, '');
  let active = null;

  try {
    if (IS_LOCAL) {
      const tmpLedger = path.join(tmpDir, 'quota.json');
      localStore = new LocalAccountStore({
        dbPath: path.join(tmpDir, 'darsvoice.sqlite'),
        migrationsDir: path.join(ROOT, 'worker', 'migrations'),
      });
      const cfg = {
        rootDir: ROOT,
        publicDir: path.join(ROOT, 'public'),
        dataDir: tmpDir,
        host: '127.0.0.1',
        port: 0,
        geminiApiKey: '',
        translateModel: 'gemini-4-live-translate',
        apiVersion: 'v1beta',
        maxConcurrentSessions: 1,
        freeTierTpmLimit: 20000,
        tpmSafetyRatio: 0.85,
        dailySessionLimit: 40,
        dailyMinutesLimit: 180,
        ephemeralTokenTtlMinutes: 30,
        googleClientId: '',
        googleClientSecret: '',
        googleRedirectUri: '',
        allowedRedirectUris: [],
        sessionSecret: '',
        ipHashSalt: 'e2e-local-salt',
        accountQuotaLimits: {
          guestDailySessionLimit: 8,
          guestDailyMinutesLimit: 30,
          guestDailyChunksLimit: 80,
          guestMaxConcurrentSessions: 1,
          authDailySessionLimit: 25,
          authDailyMinutesLimit: 120,
          authDailyChunksLimit: 240,
          authMaxConcurrentSessions: 2,
        },
      };
      const created = createDarsVoiceServer({
        config: cfg,
        quotaGuard: new FreeTierQuotaGuard(cfg, tmpLedger),
        accountStore: localStore,
      });
      localServer = created.server;
      await new Promise((r) => localServer.listen(0, '127.0.0.1', r));
      baseUrl = `http://127.0.0.1:${localServer.address().port}`;
    }

    const baseHost = new URL(baseUrl).host;
    const isHttps = baseUrl.startsWith('https://');
    const cdpPort1 = 19400 + Math.floor(Math.random() * 400);
    active = await launchBrowser(userDataDir, cdpPort1);

    const evalJs = async (expression, cdp = active.cdp) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        const msg = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS evaluation error';
        throw new Error(msg);
      }
      return r.result?.value;
    };

    const waitLoad = async (url, cdp = active.cdp) => {
      const before = cdp.events.length;
      await cdp.send('Page.navigate', { url });
      for (let i = 0; i < 60; i += 1) {
        if (cdp.events.slice(before).some((e) => e.method === 'Page.loadEventFired')) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      await new Promise((r) => setTimeout(r, 800));
    };

    // 1. Check '/'
    await waitLoad(`${baseUrl}/`);
    const home = await evalJs(`({
      privacyHref: document.querySelector('footer a[href="/privacy"]')?.getAttribute('href'),
      hasBkash: document.body.innerText.includes('01643844182'),
      hasQr: /bkash-qr/i.test(document.documentElement.innerHTML),
    })`);
    assert.equal(home.privacyHref, '/privacy');
    assert.equal(home.hasBkash, true);
    assert.equal(home.hasQr, false);

    // 2. Check '/privacy'
    await waitLoad(`${baseUrl}/privacy`);
    const priv = await evalJs(`({
      h1: document.querySelector('h1')?.innerText?.trim(),
      hasDeleteDoc: document.body.innerText.includes('DELETE /api/account'),
    })`);
    assert.ok(priv.h1?.includes('Privacy'));
    assert.equal(priv.hasDeleteDoc, true);

    // 3. Check '/dars-room' + first-visit guest provisioning
    const reqStartIdx = active.cdp.events.length;
    await waitLoad(`${baseUrl}/dars-room`);
    await new Promise((r) => setTimeout(r, 1400));

    // Verify zero /api/* calls leaked to *.workers.dev
    const apiUrls = active.cdp.events
      .slice(reqStartIdx)
      .filter((e) => e.method === 'Network.requestWillBeSent')
      .map((e) => e.params?.request?.url || '')
      .filter((u) => u.includes('/api/'));
    assert.ok(apiUrls.length >= 2, `Expected >=2 /api/ requests on /dars-room, got ${apiUrls.length}`);
    for (const u of apiUrls) {
      const parsed = new URL(u);
      assert.equal(parsed.host, baseHost, `Expected same-origin /api/ call on ${baseHost}, got ${u}`);
      assert.equal(parsed.hostname.endsWith('.workers.dev'), false, `API leaked workers.dev origin: ${u}`);
    }

    // Verify cookie flags WITHOUT printing cookie value
    const cookiesRes = await active.cdp.send('Network.getCookies', { urls: [baseUrl] });
    const dvCookie = cookiesRes.cookies.find((c) => c.name === 'dv_session');
    assert.ok(dvCookie, 'Expected dv_session cookie on first visit');
    assert.equal(dvCookie.httpOnly, true, 'dv_session MUST be HttpOnly');
    assert.equal(dvCookie.sameSite, 'Lax', `Expected SameSite=Lax, got ${dvCookie.sameSite}`);
    if (isHttps) {
      assert.equal(dvCookie.secure, true, 'dv_session MUST be Secure on HTTPS');
    }
    assert.equal(dvCookie.domain.startsWith('.'), false, 'dv_session MUST be host-only (no leading dot Domain=)');

    const guest1 = await evalJs(`fetch('/api/auth/me', { credentials: 'include' }).then(r => r.json())`);
    assert.ok(guest1?.user?.id?.startsWith('gst_'), 'Expected anonymous gst_ user ID');
    assert.equal(guest1.authenticated, false);

    // Confirm localStorage holds zero auth/session tokens
    const lsKeys = await evalJs('Object.keys(localStorage)');
    for (const k of lsKeys) {
      assert.equal(/session|token|access|id_token/i.test(k), false, `Forbidden token key in localStorage: ${k}`);
    }

    // 4. Refresh preserves exact guest identity
    await waitLoad(`${baseUrl}/dars-room`);
    await new Promise((r) => setTimeout(r, 900));
    const guestAfterRefresh = await evalJs(`fetch('/api/auth/me', { credentials: 'include' }).then(r => r.json())`);
    assert.equal(guestAfterRefresh?.user?.id, guest1.user.id, 'Page refresh must preserve guest identity');

    // 5. Parallel /api/auth/guest requests do NOT mint duplicate guests
    const parallelIds = await evalJs(`(async () => {
      const boot = await fetch('/api/bootstrap', { credentials: 'include' }).then(r => r.json());
      const res = await Promise.all([1, 2, 3].map(() =>
        fetch('/api/auth/guest', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
          body: '{}',
        }).then(r => r.json())
      ));
      return res.map(x => x?.auth?.user?.id);
    })()`);
    assert.deepEqual(parallelIds, [guest1.user.id, guest1.user.id, guest1.user.id], 'Parallel guest calls must reuse single guest');

    const waitFor = async (expr, label, timeoutMs = 6000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = await evalJs(expr);
        if (val) return val;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Timed out waiting for: ${label}`);
    };

    // 6. Account dialog & quota readout
    await evalJs(`document.getElementById('account-trigger').click()`);
    await waitFor(`document.getElementById('account-dialog')?.open === true`, 'account dialog open');
    const dlg = await evalJs(`({
      open: document.getElementById('account-dialog')?.open,
      sessions: document.getElementById('account-quota-sessions')?.textContent?.trim(),
      minutes: document.getElementById('account-quota-minutes')?.textContent?.trim(),
      chunks: document.getElementById('account-quota-chunks')?.textContent?.trim(),
      status: document.getElementById('account-status-msg')?.textContent?.trim(),
    })`);
    assert.equal(dlg.open, true);
    assert.ok(dlg.sessions.endsWith('/ 8'), `Unexpected guest sessions quota: ${dlg.sessions}`);
    assert.ok(dlg.minutes.endsWith('/ 30 min'), `Unexpected guest minutes quota: ${dlg.minutes}`);
    assert.ok(dlg.chunks.endsWith('/ 80'), `Unexpected guest chunks quota: ${dlg.chunks}`);
    assert.ok(dlg.status.includes('not configured'), `Unexpected Google status: ${dlg.status}`);
    await evalJs(`document.getElementById('account-dialog').close()`);

    // 7. Create saved work session -> reload -> verify persisted -> rename -> delete
    const sessionTitle = `E2E-${BROWSER_KIND}-${Date.now()}`;
    const renamedTitle = `${sessionTitle}-Renamed`;
    await evalJs(`window.prompt = () => ${JSON.stringify(sessionTitle)}; document.getElementById('save-work-session-btn').click();`);
    await waitFor(`document.getElementById('saved-sessions-count')?.textContent?.trim() === '1'`, 'saved session count 1');
    const savedBeforeReload = await evalJs(`({
      count: document.getElementById('saved-sessions-count')?.textContent?.trim(),
      text: document.getElementById('saved-sessions-list')?.innerText?.trim(),
    })`);
    assert.equal(savedBeforeReload.count, '1');
    assert.ok(savedBeforeReload.text.includes(sessionTitle));

    await waitLoad(`${baseUrl}/dars-room`);
    await waitFor(`document.getElementById('saved-sessions-list')?.innerText?.includes(${JSON.stringify(sessionTitle)})`, 'saved session persisted across reload');
    const savedAfterReload = await evalJs(`document.getElementById('saved-sessions-list')?.innerText?.trim()`);
    assert.ok(savedAfterReload.includes(sessionTitle), 'Saved session must persist across reload');

    await evalJs(`window.prompt = () => ${JSON.stringify(renamedTitle)}; document.querySelector('[data-act="rename"]').click();`);
    await waitFor(`document.getElementById('saved-sessions-list')?.innerText?.includes(${JSON.stringify(renamedTitle)})`, 'renamed saved session');
    const afterRename = await evalJs(`document.getElementById('saved-sessions-list')?.innerText?.trim()`);
    assert.ok(afterRename.includes(renamedTitle), 'Renamed title must update cleanly');

    await evalJs(`document.querySelector('[data-act="delete"]').click();`);
    await waitFor(`document.getElementById('saved-sessions-count')?.textContent?.trim() === '0'`, 'saved session deleted');
    const afterDel = await evalJs(`document.getElementById('saved-sessions-count')?.textContent?.trim()`);
    assert.equal(afterDel, '0', 'Deleting saved session must return count to 0');

    // Collect run-1 errors
    const exceptions1 = active.cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErr1 = active.cdp.events
      .filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error')
      .filter((e) => !String(e.params?.args?.[0]?.value || '').includes('fonts.g'));

    // 8. Full browser restart with same userDataDir preserves persistent dv_session cookie & guest ID
    await closeBrowserSafely(active.proc, active.cdp);
    active = null;
    await new Promise((r) => setTimeout(r, 400));

    const cdpPort2 = 19800 + Math.floor(Math.random() * 400);
    active = await launchBrowser(userDataDir, cdpPort2);
    await waitLoad(`${baseUrl}/dars-room`);
    await new Promise((r) => setTimeout(r, 1100));
    const guestAfterRestart = await evalJs(`fetch('/api/auth/me', { credentials: 'include' }).then(r => r.json())`);
    assert.equal(
      guestAfterRestart?.user?.id,
      guest1.user.id,
      `Browser restart lost guest identity: before=${guest1.user.id}, after=${guestAfterRestart?.user?.id}`
    );

    const exceptions2 = active.cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErr2 = active.cdp.events
      .filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error')
      .filter((e) => !String(e.params?.args?.[0]?.value || '').includes('fonts.g'));

    assert.equal(exceptions1.length + exceptions2.length, 0, 'Expected 0 page exceptions');
    assert.equal(consoleErr1.length + consoleErr2.length, 0, 'Expected 0 console errors');

    console.log(JSON.stringify({
      ok: true,
      target: baseUrl,
      browser: BROWSER_KIND,
      mobileUa: MOBILE_UA,
      apiCallsChecked: apiUrls.length,
      cookieMeta: { httpOnly: dvCookie.httpOnly, secure: dvCookie.secure, sameSite: dvCookie.sameSite, hostOnly: !dvCookie.domain.startsWith('.') },
      guestStableAcrossRefresh: true,
      guestStableAcrossRestart: true,
      parallelGuestDedupOk: true,
      savedSessionCrudPersisted: true,
      localStorageKeys: lsKeys,
      exceptions: 0,
      consoleErrors: 0,
    }, null, 2));
  } finally {
    if (active) {
      await closeBrowserSafely(active.proc, active.cdp);
      active = null;
    }
    if (localServer) {
      await new Promise((r) => localServer.close(r));
    }
    localStore?.close?.();
    await removeDirSafely(tmpDir);
  }
}

main().catch((err) => {
  console.error('BROWSER E2E FAILED:', err);
  process.exit(1);
});
