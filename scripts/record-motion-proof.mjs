/**
 * Records REAL MP4 motion proof videos + contact sheets against live DarsVoice
 * using headless Chrome CDP (Node 22+ built-in WebSocket) + local FFmpeg.
 * Zero Playwright/Puppeteer install required!
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TARGET_ORIGIN = process.env.DARSVOICE_URL || 'https://darsvoice.pages.dev';
const OUT_DIR = path.resolve('docs', 'recordings');
const SHEET_DIR = path.resolve('docs', 'screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHEET_DIR, { recursive: true });

function findChrome() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('No Chrome/Edge executable found.');
}

async function waitForJson(url, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function captureScenario(cdp, { name, url, width, height, mobile = false, userAgent = null, scrollSteps = [] }) {
  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), `dv-rec-${name}-`));
  try {
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    if (userAgent) await cdp.send('Emulation.setUserAgentOverride', { userAgent });

    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 1800));

    let frameIdx = 0;
    const snap = async () => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(framesDir, `f_${String(frameIdx).padStart(4, '0')}.png`), Buffer.from(data, 'base64'));
      frameIdx += 1;
    };

    // First capture idle hero wave motion (12 frames ~ 1.8s of live canvas motion)
    for (let i = 0; i < 12; i += 1) {
      await snap();
      await new Promise((r) => setTimeout(r, 90));
    }

    // Smooth scroll steps proving scroll-progress bar, parallax & staggered reveal transitions
    for (const targetY of scrollSteps) {
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo({ top: ${targetY}, behavior: 'smooth' })` });
      for (let i = 0; i < 8; i += 1) {
        await new Promise((r) => setTimeout(r, 95));
        await snap();
      }
    }

    const mp4Path = path.join(OUT_DIR, `${name}.mp4`);
    execFileSync('ffmpeg', [
      '-y',
      '-framerate', '8',
      '-i', path.join(framesDir, 'f_%04d.png'),
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-vf', `scale=${width - (width % 2)}:${height - (height % 2)}`,
      mp4Path,
    ], { stdio: 'pipe' });

    // Extract 6 evenly spaced frames into a 3x2 contact sheet for visual verification
    const sheetPath = path.join(SHEET_DIR, `${name}_sheet.png`);
    const pick = [0, 5, 11, Math.floor(frameIdx * 0.55), Math.floor(frameIdx * 0.78), Math.max(0, frameIdx - 1)];
    const tempPick = fs.mkdtempSync(path.join(os.tmpdir(), `dv-sh-${name}-`));
    pick.forEach((srcIdx, i) => {
      const src = path.join(framesDir, `f_${String(Math.min(srcIdx, frameIdx - 1)).padStart(4, '0')}.png`);
      fs.copyFileSync(src, path.join(tempPick, `s_${i}.png`));
    });
    execFileSync('ffmpeg', [
      '-y',
      '-i', path.join(tempPick, 's_%d.png'),
      '-filter_complex', 'scale=480:-1,tile=3x2:padding=8:margin=8:color=0x060a08',
      '-frames:v', '1',
      sheetPath,
    ], { stdio: 'pipe' });
    fs.rmSync(tempPick, { recursive: true, force: true });

    const stats = fs.statSync(mp4Path);
    console.log(`RECORDED ${name}: ${frameIdx} frames -> ${mp4Path} (${stats.size} bytes) | sheet=${sheetPath}`);
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
}

const chromePath = findChrome();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-chrome-'));
const port = 9333;
const chrome = spawn(chromePath, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userData}`,
  '--no-first-run',
  '--disable-gpu-sandbox',
  '--hide-scrollbars',
  'about:blank',
], { stdio: 'ignore' });

try {
  const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.ready;

  await captureScenario(cdp, {
    name: 'darsvoice_home_desktop_motion',
    url: `${TARGET_ORIGIN}/`,
    width: 1440,
    height: 900,
    scrollSteps: [650, 1450, 2350, 3250, 4150],
  });

  await captureScenario(cdp, {
    name: 'darsvoice_studio_desktop_motion',
    url: `${TARGET_ORIGIN}/dars-room`,
    width: 1440,
    height: 900,
    scrollSteps: [450, 950],
  });

  await captureScenario(cdp, {
    name: 'darsvoice_mobile_390_motion',
    url: `${TARGET_ORIGIN}/`,
    width: 390,
    height: 844,
    mobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-A245F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    scrollSteps: [700, 1550, 2500, 3600],
  });

  cdp.close();
} finally {
  chrome.kill();
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
}
