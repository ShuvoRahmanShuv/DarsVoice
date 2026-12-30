/**
 * DarsVoice — Male-Only Modular Local TTS Provider Service.
 *
 * Strictly enforces verified, permissively licensed MALE narrator voices only.
 * Female voices and NC-restricted voices (en_US-ryan-medium, OmniVoice) are excluded.
 *
 * Installed local engines (`.venv-tts` via `server/tts-worker.py`):
 *   - English Male: Kokoro-82M (`Apache-2.0`, George/Michael), Libra-TTS (`Apache-2.0`, Bob/Omar), Piper (`MIT + CC0`, Joe)
 *   - Bengali Male: Libra-TTS (`Apache-2.0`, Omar), Piper `bn_BD-google-medium` (`MIT + CC BY-SA 4.0 & CMU`, spk0/spk1)
 *
 * Optional loopback OpenAI-compatible external TTS adapter (`http://127.0.0.1:<port>/v1/audio/speech`)
 * supports Maya 2 Native male voices (Anirban, Vasant, Siddhant on Linux CUDA) or local VoiceStudio
 * without AGPL code coupling.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';

const execFileAsync = promisify(execFile);

export const V1_LOCAL_VOICE_CATALOG = Object.freeze([
  {
    id: 'kokoro_en_george',
    engine: 'kokoro',
    engineLabel: 'Kokoro-82M (ONNX)',
    lang: 'en',
    gender: 'male',
    name: 'George',
    role: 'Mature Scholarly Male',
    label: 'George — Mature Scholarly Male (Kokoro-82M)',
    license: 'Apache-2.0',
    publicSafe: true,
    recommended: true,
    processingMode: 'Local CPU (~0.9x RTF)',
    supportedStyles: ['calm'],
    bundledSampleUrl: '/demo/voices/kokoro_en_george.wav',
    previewText:
      "In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqidah, and the Sunnah of the Prophet, may Allah's peace and blessings be upon him, citing Shaykh al-Islam Ibn Taymiyyah and the methodology of the Salaf.",
  },
  {
    id: 'kokoro_en_michael',
    engine: 'kokoro',
    engineLabel: 'Kokoro-82M (ONNX)',
    lang: 'en',
    gender: 'male',
    name: 'Michael',
    role: 'Warm Deep Male',
    label: 'Michael — Warm Deep Male (Kokoro-82M)',
    license: 'Apache-2.0',
    publicSafe: true,
    recommended: false,
    processingMode: 'Local CPU (~1.2x RTF)',
    supportedStyles: ['calm'],
    bundledSampleUrl: '/demo/voices/kokoro_en_michael.wav',
    previewText:
      'Shaykh al-Islam Ibn Taymiyyah and Al-Hafiz Ibn Hajar followed the methodology of the Salaf in authentic Hadith and Tafsir.',
  },
  {
    id: 'libra_en_bob',
    engine: 'libra',
    engineLabel: 'Libra-TTS (ONNX)',
    lang: 'en',
    gender: 'male',
    name: 'Bob',
    role: 'Documentary Studio Male',
    label: 'Bob — Documentary Studio Male (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    recommended: true,
    processingMode: 'GPU Live (2.4 GB VRAM) / CPU Preview',
    supportedStyles: ['documentary', 'calm', 'warm', 'serious'],
    bundledSampleUrl: '/demo/voices/libra_en_bob.wav',
    previewText:
      "In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqidah, and the Sunnah of the Prophet, may Allah's peace and blessings be upon him.",
  },
  {
    id: 'libra_en_omar',
    engine: 'libra',
    engineLabel: 'Libra-TTS (ONNX)',
    lang: 'en',
    gender: 'male',
    name: 'Omar',
    role: 'Calm Scholarly Male',
    label: 'Omar — Calm Scholarly Male (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    recommended: false,
    processingMode: 'GPU Live (2.4 GB VRAM) / CPU Preview',
    supportedStyles: ['calm', 'documentary', 'warm'],
    bundledSampleUrl: '/demo/voices/libra_en_omar.wav',
    previewText:
      'In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, and the methodology of the Salaf.',
  },
  {
    id: 'piper_en_joe',
    engine: 'piper',
    engineLabel: 'Piper ONNX',
    lang: 'en',
    gender: 'male',
    name: 'Joe',
    role: 'Lightweight Fast Male',
    label: 'Joe — Ultra-Fast Lightweight Male (Piper CC0)',
    license: 'MIT + CC0 Public Domain',
    publicSafe: true,
    recommended: false,
    processingMode: 'Local CPU Real-Time (0.28x RTF)',
    supportedStyles: ['neutral'],
    bundledSampleUrl: '/demo/voices/piper_en_joe.wav',
    previewText:
      'Allah Almighty commanded Tawheed and forbade Shirk. The Sunnah and Aqidah of the Salaf are clear.',
  },
  {
    id: 'libra_bn_omar',
    engine: 'libra',
    engineLabel: 'Libra-TTS (ONNX)',
    lang: 'bn',
    gender: 'male',
    name: 'ওমর (Omar)',
    role: 'প্রাকৃতিক শান্ত পুরুষ বর্ণনাকারী',
    label: 'ওমর — প্রাকৃতিক শান্ত পুরুষ কণ্ঠ (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    recommended: true,
    processingMode: 'GPU Live (2.4 GB VRAM) / CPU Preview',
    supportedStyles: ['calm', 'warm', 'documentary'],
    bundledSampleUrl: '/demo/voices/libra_bn_omar.wav',
    previewText:
      'কিতাবুত তাওহীদের এই দারসে শাইখ আব্দুর রাজ্জাক আল-বদর তাওহীদ, শিরক, আকীদাহ এবং নবী সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের সুন্নাহ ব্যাখ্যা করেছেন।',
  },
  {
    id: 'piper_bn_spk0',
    engine: 'piper',
    engineLabel: 'Piper ONNX (bn_BD)',
    lang: 'bn',
    gender: 'male',
    name: 'বাংলা বর্ণনাকারী ১',
    role: 'দ্রুত স্পষ্ট পুরুষ কণ্ঠ',
    label: 'বাংলা বর্ণনাকারী ১ — দ্রুত স্পষ্ট পুরুষ কণ্ঠ (Piper bn_BD)',
    license: 'MIT + CC BY-SA 4.0 & CMU',
    publicSafe: true,
    recommended: true,
    processingMode: 'Local CPU Real-Time (0.10x RTF)',
    supportedStyles: ['neutral'],
    bundledSampleUrl: '/demo/voices/piper_bn_spk0.wav',
    previewText:
      'কিতাবুত তাওহীদের এই দারসে শাইখ আব্দুর রাজ্জাক আল-বদর তাওহীদ, শিরক, আকীদাহ এবং সুন্নাহ ব্যাখ্যা করেছেন।',
  },
  {
    id: 'piper_bn_spk1',
    engine: 'piper',
    engineLabel: 'Piper ONNX (bn_BD)',
    lang: 'bn',
    gender: 'male',
    name: 'বাংলা বর্ণনাকারী ২',
    role: 'গভীর শান্ত পুরুষ কণ্ঠ',
    label: 'বাংলা বর্ণনাকারী ২ — গভীর শান্ত পুরুষ কণ্ঠ (Piper bn_BD)',
    license: 'MIT + CC BY-SA 4.0 & CMU',
    publicSafe: true,
    recommended: false,
    processingMode: 'Local CPU Real-Time (0.08x RTF)',
    supportedStyles: ['neutral'],
    bundledSampleUrl: '/demo/voices/piper_bn_spk1.wav',
    previewText:
      'শাইখুল ইসলাম ইবনু তাইমিয়্যাহ এবং ইমাম বুখারী সালাফে সালিহীনের মানহাজ অনুযায়ী সহীহ হাদীস ও তাফসীর অনুসরণ করেছেন।',
  },
]);

export function isLoopbackUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

export class LocalTtsService {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.previewCacheDir = path.join(rootDir, 'data', 'tts-previews');
    this.publicDir = path.join(rootDir, 'public');
    fs.mkdirSync(this.previewCacheDir, { recursive: true });
    this.workerScript = path.join(rootDir, 'server', 'tts-worker.py');
    this.pythonExe = this._resolvePython();
    this._daemon = null;
    this._daemonReady = null;
    this._daemonRl = null;
    this._daemonReqId = 0;
    this._daemonPending = new Map();
    this._daemonQueue = Promise.resolve();
    this._memCache = new Map();
    this._memCacheMax = 48;
  }

  _rememberWav(cacheKey, buf) {
    if (this._memCache.has(cacheKey)) this._memCache.delete(cacheKey);
    this._memCache.set(cacheKey, buf);
    while (this._memCache.size > this._memCacheMax) {
      const oldest = this._memCache.keys().next().value;
      this._memCache.delete(oldest);
    }
  }

  async _ensureDaemon() {
    if (this._daemon && !this._daemon.killed && this._daemon.exitCode === null && this._daemonReady) {
      await this._daemonReady;
      return this._daemon;
    }
    this._killDaemonSync();
    const proc = spawn(this.pythonExe, [this.workerScript, '--daemon'], {
      cwd: this.rootDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this._daemon = proc;
    const rl = readline.createInterface({ input: proc.stdout });
    this._daemonRl = rl;
    let resolveReady;
    let rejectReady;
    this._daemonReady = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    const readyTimer = setTimeout(() => {
      rejectReady(new Error('TTS daemon startup timed out'));
      this._killDaemonSync();
    }, 30_000);

    rl.on('line', (line) => {
      let msg = null;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.ready) {
        clearTimeout(readyTimer);
        resolveReady(true);
        return;
      }
      if (msg.id !== undefined && this._daemonPending.has(msg.id)) {
        const entry = this._daemonPending.get(msg.id);
        this._daemonPending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error || 'TTS daemon synthesis failed'));
      }
    });

    const onClose = () => {
      clearTimeout(readyTimer);
      rejectReady?.(new Error('TTS daemon exited before ready'));
      for (const [, entry] of this._daemonPending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('TTS daemon exited unexpectedly'));
      }
      this._daemonPending.clear();
      if (this._daemon === proc) {
        this._daemon = null;
        this._daemonReady = null;
        this._daemonRl = null;
      }
    };
    proc.on('exit', onClose);
    proc.on('error', onClose);
    proc.stderr?.on('data', () => {}); // Prevent stderr pipe deadlock on Windows

    await this._daemonReady;
    return proc;
  }

  _runDaemonSynth({ voiceId, text, speed, style, outWav }) {
    const task = this._daemonQueue.then(async () => {
      const proc = await this._ensureDaemon();
      const id = ++this._daemonReqId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._daemonPending.delete(id);
          reject(new Error('TTS daemon request timed out'));
          this._killDaemonSync();
        }, 120_000);
        this._daemonPending.set(id, { resolve, reject, timer });
        const payload = JSON.stringify({ id, voice: voiceId, text, speed, style: style || '', out: outWav }) + '\n';
        proc.stdin.write(payload, 'utf8');
      });
    });
    this._daemonQueue = task.catch(() => {});
    return task;
  }

  _killDaemonSync() {
    try { this._daemonRl?.close?.(); } catch {}
    try { this._daemon?.kill?.(); } catch {}
    this._daemon = null;
    this._daemonReady = null;
    this._daemonRl = null;
  }

  async close() {
    if (this._daemon && !this._daemon.killed && this._daemon.exitCode === null) {
      try {
        this._daemon.stdin.write(JSON.stringify({ id: ++this._daemonReqId, cmd: 'quit' }) + '\n');
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    this._killDaemonSync();
  }

  _resolvePython() {
    const winVenv = path.join(this.rootDir, '.venv-tts', 'Scripts', 'python.exe');
    if (fs.existsSync(winVenv)) return winVenv;
    const nixVenv = path.join(this.rootDir, '.venv-tts', 'bin', 'python');
    if (fs.existsSync(nixVenv)) return nixVenv;
    return null;
  }

  isLocalWorkerAvailable() {
    return Boolean(this.pythonExe && fs.existsSync(this.workerScript));
  }

  getCatalog() {
    const workerReady = this.isLocalWorkerAvailable();
    const voices = V1_LOCAL_VOICE_CATALOG.map((v) => {
      const sampleFile = v.bundledSampleUrl
        ? path.join(this.publicDir, v.bundledSampleUrl.replace(/^\/+/, ''))
        : null;
      const sampleExists = Boolean(sampleFile && fs.existsSync(sampleFile) && fs.statSync(sampleFile).size > 44);
      return {
        ...v,
        available: workerReady || sampleExists,
        liveSynthesisReady: workerReady,
        bundledSampleReady: sampleExists,
        bundledSampleUrl: sampleExists ? v.bundledSampleUrl : null,
      };
    }).filter((v) => v.available);

    return {
      localWorkerAvailable: workerReady,
      maleOnly: true,
      voices,
      externalServerNote:
        'Optional loopback OpenAI-compatible TTS servers (e.g. Maya 2 Native male voices Anirban, Vasant, Siddhant on Linux CUDA, or local VoiceStudio /v1/audio/speech) are supported over http://127.0.0.1:<port>/v1/audio/speech without AGPL code coupling.',
    };
  }

  async synthesizePreview({ voiceId, text, speed = 1.0, style = '', customEndpoint = '' }) {
    const cleanSpeed = Math.max(0.75, Math.min(1.35, Number(speed) || 1.0));
    const cleanStyle = String(style || '').trim().toLowerCase();

    if (customEndpoint) {
      if (!isLoopbackUrl(customEndpoint)) {
        const err = new Error('Custom TTS endpoint must be a local loopback URL (http://127.0.0.1:... or http://localhost:...).');
        err.statusCode = 400;
        throw err;
      }
      const res = await fetch(customEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'tts-1',
          voice: voiceId || 'Anirban',
          input: text || 'Peace be upon you. This is a DarsVoice male narrator preview.',
          speed: cleanSpeed,
          response_format: 'wav',
        }),
      });
      if (!res.ok) {
        const err = new Error(`Local external TTS server returned HTTP ${res.status}`);
        err.statusCode = 502;
        throw err;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return { wavBuffer: buf, contentType: res.headers.get('content-type') || 'audio/wav', cached: false, engine: 'external-loopback' };
    }

    const spec = V1_LOCAL_VOICE_CATALOG.find((v) => v.id === voiceId && v.gender === 'male');
    if (!spec) {
      const err = new Error(`Unsupported, non-male, or unlicensed voiceId "${voiceId}". DarsVoice allows verified male narrators only.`);
      err.statusCode = 400;
      throw err;
    }

    const isDefaultRequest =
      (!text || String(text).trim() === spec.previewText) &&
      Math.abs(cleanSpeed - 1.0) < 0.01 &&
      (!cleanStyle || cleanStyle === spec.supportedStyles[0]);
    if (isDefaultRequest && spec.bundledSampleUrl) {
      const sampleFile = path.join(this.publicDir, spec.bundledSampleUrl.replace(/^\/+/, ''));
      if (fs.existsSync(sampleFile) && fs.statSync(sampleFile).size > 44) {
        return {
          wavBuffer: fs.readFileSync(sampleFile),
          contentType: 'audio/wav',
          cached: true,
          engine: spec.engine,
          license: spec.license,
          voiceLabel: spec.label,
        };
      }
    }

    if (!this.isLocalWorkerAvailable()) {
      const err = new Error('Local TTS runtime (.venv-tts) is not installed on this machine.');
      err.statusCode = 503;
      throw err;
    }

    const finalText = String(text || spec.previewText).trim().slice(0, 900);
    const cacheKey = crypto
      .createHash('sha256')
      .update(`${voiceId}|${cleanSpeed.toFixed(2)}|${cleanStyle}|${finalText}`)
      .digest('hex')
      .slice(0, 20);
    const memHit = this._memCache.get(cacheKey);
    if (memHit) {
      this._rememberWav(cacheKey, memHit);
      return { wavBuffer: memHit, contentType: 'audio/wav', cached: true, engine: `${spec.engine}-memcache`, license: spec.license, voiceLabel: spec.label };
    }
    const outWav = path.join(this.previewCacheDir, `${voiceId}_${cacheKey}.wav`);

    if (fs.existsSync(outWav) && fs.statSync(outWav).size > 44) {
      const diskBuf = fs.readFileSync(outWav);
      this._rememberWav(cacheKey, diskBuf);
      return { wavBuffer: diskBuf, contentType: 'audio/wav', cached: true, engine: spec.engine, license: spec.license, voiceLabel: spec.label };
    }

    let usedDaemon = false;
    try {
      await this._runDaemonSynth({
        voiceId,
        text: finalText,
        speed: cleanSpeed,
        style: cleanStyle && spec.supportedStyles.includes(cleanStyle) ? cleanStyle : '',
        outWav,
      });
      usedDaemon = true;
    } catch {
      const cliArgs = [this.workerScript, '--voice', voiceId, '--text', finalText, '--speed', String(cleanSpeed), '--out', outWav];
      if (cleanStyle && spec.supportedStyles.includes(cleanStyle)) {
        cliArgs.push('--style', cleanStyle);
      }
      await execFileAsync(this.pythonExe, cliArgs, {
        cwd: this.rootDir,
        timeout: 240_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    }

    if (!fs.existsSync(outWav)) {
      const err = new Error('Local TTS worker completed without producing a WAV file.');
      err.statusCode = 500;
      throw err;
    }

    const buf = fs.readFileSync(outWav);
    this._rememberWav(cacheKey, buf);
    return { wavBuffer: buf, contentType: 'audio/wav', cached: false, engine: usedDaemon ? `${spec.engine}-daemon` : spec.engine, license: spec.license, voiceLabel: spec.label };
  }
}
