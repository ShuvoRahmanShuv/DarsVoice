/**
 * DarsVoice V1.1 — Cross-Shell Safe Local Server Launcher & PID-Scoped Stopper.
 *
 * Called by Start-DarsVoice.bat and Stop-DarsVoice.bat:
 *   - `start [--no-browser]`: Checks health to prevent duplicates, spawns detached
 *     `node server/index.mjs` without inheriting parent pipes, records exact PID in
 *     `data/darsvoice.pid`, waits for HTTP 200 `/api/health`, and opens Chrome/Edge.
 *   - `stop`: Verifies the recorded PID belongs to DarsVoice's `server/index.mjs`
 *     before stopping it cleanly (never kills unrelated Node.js processes).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const PID_FILE = path.join(DATA_DIR, 'darsvoice.pid');
const OUT_LOG = path.join(DATA_DIR, 'darsvoice-server.log');
const ERR_LOG = path.join(DATA_DIR, 'darsvoice-server.err.log');
const APP_URL = 'http://127.0.0.1:3000';
const HEALTH_URL = `${APP_URL}/api/health`;

async function isHealthy() {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok && data?.service === 'darsvoice');
  } catch {
    return false;
  }
}

function findBrowserExecutable() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localApp = process.env.LocalAppData || '';
  const candidates = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function openBrowser(url) {
  const exe = findBrowserExecutable();
  if (exe) {
    const p = spawn(exe, [url], { detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
    return path.basename(exe);
  }
  const p = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
  return 'default browser';
}

function inspectWinPidCommandLine(pid) {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction SilentlyContinue; if ($p) { Write-Output ($p.Name + '|' + $p.CommandLine) }`,
      ],
      { encoding: 'utf8', timeout: 5000 }
    ).trim();
    return out;
  } catch {
    return '';
  }
}

async function cmdStart(noBrowser) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'server', 'index.mjs'))) {
    console.error('[ERROR] Missing server/index.mjs.');
    process.exit(1);
  }
  if (!fs.existsSync(path.join(ROOT, 'public', 'index.html'))) {
    console.error('[ERROR] Missing public/index.html.');
    process.exit(1);
  }

  if (await isHealthy()) {
    console.log(`[OK] DarsVoice is already running at ${APP_URL} (duplicate server prevented).`);
  } else {
    console.log('[1/3] Starting local DarsVoice server...');
    const outFd = fs.openSync(OUT_LOG, 'a');
    const errFd = fs.openSync(ERR_LOG, 'a');
    const child = spawn(process.execPath, ['server/index.mjs'], {
      cwd: ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', outFd, errFd],
    });
    child.unref();
    fs.closeSync(outFd);
    fs.closeSync(errFd);

    fs.writeFileSync(PID_FILE, String(child.pid), 'utf8');
    console.log(`[2/3] Waiting for HTTP health check at ${HEALTH_URL} (PID ${child.pid})...`);

    let ready = false;
    for (let i = 0; i < 30; i++) {
      if (await isHealthy()) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!ready) {
      console.error(`[ERROR] DarsVoice did not respond at ${HEALTH_URL} within 15 seconds.`);
      if (fs.existsSync(ERR_LOG)) {
        console.error(fs.readFileSync(ERR_LOG, 'utf8').slice(-800));
      }
      process.exit(1);
    }
    console.log('[3/3] Local DarsVoice server is healthy and ready!');
  }

  if (!noBrowser) {
    const browserName = openBrowser(APP_URL);
    console.log(`[OK] Opened ${APP_URL} in ${browserName}.`);
  }
  console.log(`DarsVoice local URL: ${APP_URL}`);
}

async function cmdStop() {
  let stopped = false;
  if (fs.existsSync(PID_FILE)) {
    const raw = fs.readFileSync(PID_FILE, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    if (Number.isFinite(pid) && pid > 0) {
      const info = inspectWinPidCommandLine(pid);
      if (info && /^node\.exe\|/i.test(info) && info.toLowerCase().includes('server/index.mjs')) {
        try {
          process.kill(pid, 'SIGTERM');
          console.log(`[OK] Stopped DarsVoice server (PID ${pid}).`);
          stopped = true;
        } catch (err) {
          console.log(`[INFO] Could not stop PID ${pid}: ${err.message}`);
        }
      } else {
        console.log(`[INFO] Recorded PID ${pid} is not an active DarsVoice server process.`);
      }
    }
    try {
      fs.unlinkSync(PID_FILE);
    } catch {}
  }

  if (!stopped) {
    console.log('[INFO] DarsVoice server is not currently running.');
  }
}

const action = process.argv[2] || 'start';
const noBrowser = process.argv.includes('--no-browser');

if (action === 'stop') {
  await cmdStop();
} else {
  await cmdStart(noBrowser);
}
