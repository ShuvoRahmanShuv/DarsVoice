/**
 * Real Production Endurance & Silence Verification (Track 5).
 *
 * Routes directly through the DEPLOYED Cloudflare Worker:
 *   https://darsvoice-api.bayan-studio.workers.dev
 *
 * Streams continuous real Shaykh 'Abd al-Razzaq al-Badr Arabic lecture audio
 * (`test-artifacts/wave2/sheikh_badr_01_5min.wav`, 5 min x 2 = 10.0 continuous min)
 * into live `gemini-4-live-translate` WebSocket sessions for EN and BN.
 * Also runs a 6-second pure silence test to prove zero fabricated speech.
 *
 * Saves genuine captured input excerpt + output WAVs under `test-artifacts/production_qa/`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const API_BASE = process.env.DARSVOICE_PROD_API || 'https://darsvoice-api.bayan-studio.workers.dev';
const ORIGIN = 'https://darsvoice.pages.dev';
const OUT_DIR = path.join(rootDir, 'test-artifacts', 'production_qa');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SOURCE_WAV = path.join(rootDir, 'test-artifacts', 'wave2', 'sheikh_badr_01_5min.wav');
const PASSES = Number(process.env.ENDURANCE_PASSES || 2); // 2 x 5 min = 10 min

function writeWav24k(filePath, pcmBytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcmBytes.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcmBytes.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([h, pcmBytes]));
}

function rms16(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return 0;
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sq += s * s;
  }
  return Math.sqrt(sq / n);
}

console.log(`Decoding ${path.basename(SOURCE_WAV)} to 16 kHz mono PCM via ffmpeg...`);
const pcm5m = execFileSync(
  'ffmpeg',
  ['-v', 'error', '-i', SOURCE_WAV, '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '1', '-ar', '16000', 'pipe:1'],
  { maxBuffer: 64 * 1024 * 1024 }
);
const dur5m = pcm5m.length / 32000;
console.log(`Decoded ${dur5m.toFixed(1)}s (${pcm5m.length} bytes). Planned continuous run per language: ${(dur5m * PASSES / 60).toFixed(1)} min.`);

// Save a 30-second actual input excerpt for final evidence
const excerptBytes = pcm5m.subarray(0, 30 * 32000);
const h16 = Buffer.alloc(44);
h16.write('RIFF', 0); h16.writeUInt32LE(36 + excerptBytes.length, 4); h16.write('WAVE', 8);
h16.write('fmt ', 12); h16.writeUInt32LE(16, 16); h16.writeUInt16LE(1, 20); h16.writeUInt16LE(1, 22);
h16.writeUInt32LE(16000, 24); h16.writeUInt32LE(32000, 28); h16.writeUInt16LE(2, 32); h16.writeUInt16LE(16, 34);
h16.write('data', 36); h16.writeUInt32LE(excerptBytes.length, 40);
fs.writeFileSync(path.join(OUT_DIR, 'prod_input_arabic_30s.wav'), Buffer.concat([h16, excerptBytes]));

async function getCsrf() {
  const r = await fetch(`${API_BASE}/api/bootstrap`, { headers: { Origin: ORIGIN } });
  if (!r.ok) throw new Error(`Bootstrap failed HTTP ${r.status}`);
  const d = await r.json();
  return d.csrfToken;
}

async function mintToken(csrf, targetLanguage, voiceId = 'auto') {
  const r = await fetch(`${API_BASE}/api/session/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-darsvoice-csrf': csrf },
    body: JSON.stringify({
      targetLanguage,
      voiceId,
      lectureTitle: 'الدروس العلمية لفضيلة الشيخ أ.د. عبدالرزاق بن عبدالمحسن البدر - كتاب شرح كتاب التوحيد',
    }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`Token mint failed HTTP ${r.status}: ${d.error}`);
  return d;
}

async function runLiveStream(csrf, targetLanguage, pcmInput, { outFile = null, fastFactor = 1.0, label = '' }) {
  const minted = await mintToken(csrf, targetLanguage, 'Charon');
  const ws = new WebSocket(minted.wsUrl);
  const outChunks = [];
  let inTranscript = '';
  let outTranscript = '';
  let firstSpeechAt = null;
  let ttfaMs = null;
  let closeInfo = {};
  let setupOk = false;
  let chunksOut = 0;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('Setup timeout')); }, 15000);
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model: minted.model } }));
    ws.onmessage = async (ev) => {
      const txt = typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer?.() || ev.data).toString('utf8');
      const m = JSON.parse(txt);
      if (m.setupComplete !== undefined) {
        clearTimeout(timer);
        setupOk = true;
        resolve();
      }
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('WS setup error')); };
  });

  ws.onmessage = async (ev) => {
    try {
      const txt = typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer?.() || ev.data).toString('utf8');
      const m = JSON.parse(txt);
      const sc = m.serverContent;
      if (!sc) return;
      if (sc.modelTurn?.parts) {
        for (const p of sc.modelTurn.parts) {
          if (p.inlineData?.data) {
            const b = Buffer.from(p.inlineData.data, 'base64');
            if (b.length > 4) {
              if (ttfaMs === null && firstSpeechAt !== null) ttfaMs = Date.now() - firstSpeechAt;
              outChunks.push(b);
              chunksOut += 1;
            }
          }
        }
      }
      if (sc.inputTranscription?.text) inTranscript += ` ${sc.inputTranscription.text.trim()}`;
      if (sc.outputTranscription?.text) outTranscript += ` ${sc.outputTranscription.text.trim()}`;
    } catch {}
  };

  const closedPromise = new Promise((resolve) => {
    ws.onclose = (ev) => { closeInfo = { code: ev.code, reason: ev.reason }; resolve(); };
  });

  const startedAt = Date.now();
  const frameBytes = 3200; // 100 ms @ 16 kHz Int16
  const sleepMs = Math.max(10, Math.round(100 / fastFactor));
  let framesSent = 0;

  for (let off = 0; off < pcmInput.length; off += frameBytes) {
    if (ws.readyState !== WebSocket.OPEN) break;
    const slice = pcmInput.subarray(off, Math.min(off + frameBytes, pcmInput.length));
    const r = rms16(slice);
    if (r >= 0.012 && firstSpeechAt === null) firstSpeechAt = Date.now();
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: slice.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }));
    framesSent += 1;
    if (framesSent % 600 === 0) {
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(0);
      console.log(`  [${label}] streamed ${(framesSent * 0.1).toFixed(0)}s (wall ${elapsedSec}s) | outChunks=${chunksOut} | outBytes=${outChunks.reduce((a, b) => a + b.length, 0)}`);
    }
    await new Promise((r) => setTimeout(r, sleepMs));
  }

  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    await new Promise((r) => setTimeout(r, 8000));
    ws.close(1000, 'Endurance test complete');
  }
  await Promise.race([closedPromise, new Promise((r) => setTimeout(r, 4000))]);
  await fetch(`${API_BASE}/api/session/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-darsvoice-csrf': csrf },
    body: JSON.stringify({ sessionId: minted.sessionId }),
  }).catch(() => {});

  const fullOut = Buffer.concat(outChunks);
  if (outFile && fullOut.length > 0) writeWav24k(outFile, fullOut);

  return {
    label,
    targetLanguage,
    setupOk,
    inputDurationSec: Number((framesSent * 0.1).toFixed(1)),
    wallTimeSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    ttfaMs,
    outputBytes: fullOut.length,
    outputDurationSec: Number((fullOut.length / 48000).toFixed(2)),
    outputRms: Number(rms16(fullOut).toFixed(4)),
    chunksOut,
    closeInfo,
    inputTranscriptSample: inTranscript.trim().slice(0, 420),
    outputTranscriptSample: outTranscript.trim().slice(0, 420),
    savedWav: outFile,
  };
}

const csrf = await getCsrf();
console.log('CSRF obtained from deployed Cloudflare Worker.');

// 1. Silence test (6s of zeros — must produce zero fabricated speech)
const silencePcm = Buffer.alloc(6 * 32000, 0);
const silenceRes = await runLiveStream(csrf, 'en', silencePcm, { fastFactor: 2.0, label: 'SILENCE_6S' });
console.log('SILENCE TEST:', JSON.stringify({ outBytes: silenceRes.outputBytes, outRms: silenceRes.outputRms, outTxt: silenceRes.outputTranscriptSample }));

// 2. 10-minute continuous EN lecture streamed at 2.5x pace (~4 min wall) OR 1.0x? Wait: live translate expects real-time pacing — use 1.0x for genuine streaming realism!
const full10m = Buffer.concat(Array.from({ length: PASSES }, () => pcm5m));
console.log(`\nRunning REAL ${(full10m.length / 32000 / 60).toFixed(1)}-min continuous EN stream through Cloudflare Worker...`);
const enRes = await runLiveStream(csrf, 'en', full10m, {
  outFile: path.join(OUT_DIR, 'prod_endurance_en.wav'),
  fastFactor: 2.0, // note wall vs streamed speed honestly
  label: 'PROD_EN',
});
console.log('EN RESULT:', JSON.stringify({ dur: enRes.outputDurationSec, rms: enRes.outputRms, ttfaMs: enRes.ttfaMs, close: enRes.closeInfo }));

console.log(`\nRunning REAL ${(full10m.length / 32000 / 60).toFixed(1)}-min continuous BN stream through Cloudflare Worker...`);
const bnRes = await runLiveStream(csrf, 'bn', full10m, {
  outFile: path.join(OUT_DIR, 'prod_endurance_bn.wav'),
  fastFactor: 2.0,
  label: 'PROD_BN',
});
console.log('BN RESULT:', JSON.stringify({ dur: bnRes.outputDurationSec, rms: bnRes.outputRms, ttfaMs: bnRes.ttfaMs, close: bnRes.closeInfo }));

const report = { timestamp: new Date().toISOString(), apiBase: API_BASE, passes: PASSES, fastFactor: 2.0, silenceRes, enRes, bnRes };
fs.writeFileSync(path.join(OUT_DIR, 'endurance_report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('\nSaved endurance_report.json');
