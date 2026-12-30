/**
 * DarsVoice v2.4 — Repeatable Multi-Direction Speech Translation Benchmark Runner.
 *
 * Evaluates BN->EN, EN->BN, and AR->EN/BN regression across:
 *   - ASR: Normalized Unicode WER & CER + language detection accuracy
 *   - Translation: Terminology recall, critical error count, chrF-6 (supplementary)
 *   - TTS: Actual generated WAV duration, RMS dBFS, peak dBFS, clipping, leading/trailing silence, RTF
 *   - Latency & Reliability: asrMs, kbMs, mtMs, ttsMs, totalMs, P50, P95, API calls, success rate
 *
 * Strictly $0.00 Free Tier paced (>= 4.6s spacing between live Gemini API requests).
 *
 * Usage:
 *   node scripts/benchmark-v24.mjs --phase baseline
 *   node scripts/benchmark-v24.mjs --phase after
 *   node scripts/benchmark-v24.mjs --compare
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.mjs';
import { IslamicKBRetriever } from '../server/kb-retriever.mjs';
import { LocalTtsService } from '../server/local-tts-service.mjs';
import { computePcm16Rms, runModularChunkTranslation } from '../server/modular-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function argVal(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

function normForMetrics(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/[٠-٩۰-۹০-৯]/g, (c) => DIGIT_MAP[c] || c)
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function levenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  let prev = new Array(m + 1);
  let curr = new Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const tmp = prev; prev = curr; curr = tmp;
  }
  return prev[m];
}

function computeWerCer(refText, hypText) {
  const rNorm = normForMetrics(refText);
  const hNorm = normForMetrics(hypText);
  const rWords = rNorm ? rNorm.split(' ') : [];
  const hWords = hNorm ? hNorm.split(' ') : [];
  const wer = rWords.length ? Number((levenshtein(rWords, hWords) / rWords.length).toFixed(4)) : 0;
  const rChars = Array.from(rNorm.replace(/\s+/g, ''));
  const hChars = Array.from(hNorm.replace(/\s+/g, ''));
  const cer = rChars.length ? Number((levenshtein(rChars, hChars) / rChars.length).toFixed(4)) : 0;
  return { wer, cer };
}

function computeChrF(refText, hypText, maxN = 6, beta = 2) {
  const r = normForMetrics(refText).replace(/\s+/g, ' ');
  const h = normForMetrics(hypText).replace(/\s+/g, ' ');
  if (!r || !h) return 0;
  let precSum = 0;
  let recSum = 0;
  let nCount = 0;
  const getNgrams = (str, n) => {
    const arr = Array.from(str);
    const map = new Map();
    for (let i = 0; i <= arr.length - n; i += 1) {
      const g = arr.slice(i, i + n).join('');
      map.set(g, (map.get(g) || 0) + 1);
    }
    return map;
  };
  for (let n = 1; n <= maxN; n += 1) {
    const rm = getNgrams(r, n);
    const hm = getNgrams(h, n);
    if (rm.size === 0 || hm.size === 0) continue;
    let overlap = 0;
    let hTot = 0;
    let rTot = 0;
    for (const v of rm.values()) rTot += v;
    for (const [g, v] of hm.entries()) {
      hTot += v;
      if (rm.has(g)) overlap += Math.min(v, rm.get(g));
    }
    precSum += hTot ? overlap / hTot : 0;
    recSum += rTot ? overlap / rTot : 0;
    nCount += 1;
  }
  if (!nCount) return 0;
  const p = precSum / nCount;
  const rc = recSum / nCount;
  if (p + rc === 0) return 0;
  const b2 = beta * beta;
  return Number((((1 + b2) * p * rc) / (b2 * p + rc) * 100).toFixed(2));
}

function percentile(values, p) {
  const sorted = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function measureWav(wavBuf) {
  if (!wavBuf || wavBuf.byteLength <= 44) return null;
  // Parse WAV header safely (handles standard 44-byte RIFF/WAVE and extended chunks)
  let sr = 24000;
  let dataOffset = 44;
  let dataLen = wavBuf.byteLength - 44;
  try {
    if (wavBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
      let off = 12;
      while (off + 8 <= wavBuf.byteLength) {
        const chunkId = wavBuf.subarray(off, off + 4).toString('ascii');
        const chunkSize = wavBuf.readUInt32LE(off + 4);
        if (chunkId === 'fmt ' && off + 16 <= wavBuf.byteLength) {
          sr = wavBuf.readUInt32LE(off + 12);
        } else if (chunkId === 'data') {
          dataOffset = off + 8;
          dataLen = Math.min(chunkSize, wavBuf.byteLength - dataOffset);
          break;
        }
        off += 8 + chunkSize + (chunkSize % 2);
      }
    }
  } catch {}
  const n = Math.floor(dataLen / 2);
  if (n <= 0) return null;
  let sumSq = 0;
  let peak = 0;
  let clipped = 0;
  let firstActive = -1;
  let lastActive = -1;
  const thresh = 0.004;
  for (let i = 0; i < n; i += 1) {
    const s = Math.abs(wavBuf.readInt16LE(dataOffset + i * 2) / 32768);
    sumSq += s * s;
    if (s > peak) peak = s;
    if (s >= 0.995) clipped += 1;
    if (s >= thresh) {
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }
  const rms = Math.sqrt(sumSq / n);
  const durSec = n / Math.max(1, sr);
  const leadMs = firstActive >= 0 ? Math.round((firstActive / sr) * 1000) : Math.round(durSec * 1000);
  const trailMs = lastActive >= 0 ? Math.round(((n - 1 - lastActive) / sr) * 1000) : 0;
  return {
    sampleRateHz: sr,
    durationSec: Number(durSec.toFixed(3)),
    rmsDbfs: Number((20 * Math.log10(Math.max(rms, 1e-9))).toFixed(2)),
    peakDbfs: Number((20 * Math.log10(Math.max(peak, 1e-9))).toFixed(2)),
    clippedSamples: clipped,
    leadingSilenceMs: leadMs,
    trailingSilenceMs: trailMs,
  };
}

function scoreMustInclude(text, groups) {
  const low = String(text || '').normalize('NFC').replace(/[٠-٩۰-۹০-৯]/g, (c) => DIGIT_MAP[c] || c).toLowerCase();
  if (!groups || !groups.length) return { hit: 0, total: 0, missed: [] };
  let hit = 0;
  const missed = [];
  for (const g of groups) {
    const matched = g.some((v) => low.includes(String(v).normalize('NFC').replace(/[٠-٩۰-۹০-৯]/g, (c) => DIGIT_MAP[c] || c).toLowerCase()));
    if (matched) hit += 1;
    else missed.push(g[0]);
  }
  return { hit, total: groups.length, missed };
}

function loadPcm16k(sample) {
  const abs = path.join(ROOT, sample.audio_file);
  const args = ['-hide_banner', '-loglevel', 'error', '-i', abs];
  if (sample.trim_start_sec) args.push('-ss', String(sample.trim_start_sec));
  if (sample.trim_duration_sec) args.push('-t', String(sample.trim_duration_sec));
  args.push('-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1');
  return execFileSync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
}

function summarize(rows) {
  const okRows = rows.filter((r) => !r.error);
  const byDir = {};
  for (const d of ['bn->en', 'en->bn', 'ar->en', 'ar->bn']) {
    const sub = okRows.filter((r) => r.direction === d);
    if (!sub.length) continue;
    const tHit = sub.reduce((a, r) => a + r.termHit, 0);
    const tTot = sub.reduce((a, r) => a + r.termTotal, 0);
    byDir[d] = {
      count: sub.length,
      avgWerPct: Number(((sub.reduce((a, r) => a + r.wer, 0) / sub.length) * 100).toFixed(2)),
      avgCerPct: Number(((sub.reduce((a, r) => a + r.cer, 0) / sub.length) * 100).toFixed(2)),
      avgChrF: Number((sub.reduce((a, r) => a + r.chrf, 0) / sub.length).toFixed(2)),
      termRecallPct: tTot ? Number(((tHit / tTot) * 100).toFixed(2)) : 0,
      termHit: tHit,
      termTotal: tTot,
      criticalErrors: sub.reduce((a, r) => a + (r.safety?.criticalCount || 0), 0),
      forbiddenHits: sub.reduce((a, r) => a + (r.forbiddenHits?.length || 0), 0),
      avgAsrMs: Math.round(sub.reduce((a, r) => a + (r.timings?.asrMs || 0), 0) / sub.length),
      avgMtMs: Math.round(sub.reduce((a, r) => a + (r.timings?.mtMs || 0), 0) / sub.length),
      avgTtsMs: Math.round(sub.reduce((a, r) => a + (r.timings?.ttsMs || 0), 0) / sub.length),
      p50TotalMs: percentile(sub.map((r) => r.timings?.totalMs || 0), 50),
      p95TotalMs: percentile(sub.map((r) => r.timings?.totalMs || 0), 95),
    };
  }
  const allHit = okRows.reduce((a, r) => a + r.termHit, 0);
  const allTot = okRows.reduce((a, r) => a + r.termTotal, 0);
  const apiCalls = okRows.reduce((a, r) => a + (r.apiCalls || 0), 0);
  const totals = okRows.map((r) => r.timings?.totalMs || 0);
  return {
    totalSamples: rows.length,
    succeeded: okRows.length,
    failed: rows.length - okRows.length,
    successRatePct: rows.length ? Number(((okRows.length / rows.length) * 100).toFixed(1)) : 0,
    overallWerPct: okRows.length ? Number(((okRows.reduce((a, r) => a + r.wer, 0) / okRows.length) * 100).toFixed(2)) : 0,
    overallCerPct: okRows.length ? Number(((okRows.reduce((a, r) => a + r.cer, 0) / okRows.length) * 100).toFixed(2)) : 0,
    overallChrF: okRows.length ? Number((okRows.reduce((a, r) => a + r.chrf, 0) / okRows.length).toFixed(2)) : 0,
    overallTermRecallPct: allTot ? Number(((allHit / allTot) * 100).toFixed(2)) : 0,
    overallTermHit: allHit,
    overallTermTotal: allTot,
    overallCriticalErrors: okRows.reduce((a, r) => a + (r.safety?.criticalCount || 0), 0),
    overallForbiddenHits: okRows.reduce((a, r) => a + (r.forbiddenHits?.length || 0), 0),
    avgKbHits: okRows.length ? Number((okRows.reduce((a, r) => a + (r.kbHitsCount || 0), 0) / okRows.length).toFixed(2)) : 0,
    avgSilenceEdgeMs: okRows.filter((r) => r.ttsMetrics).length
      ? Math.round(
          okRows.filter((r) => r.ttsMetrics).reduce((a, r) => a + r.ttsMetrics.leadingSilenceMs + r.ttsMetrics.trailingSilenceMs, 0) /
          okRows.filter((r) => r.ttsMetrics).length
        )
      : 0,
    totalApiCalls: apiCalls,
    p50TotalMs: percentile(totals, 50),
    p95TotalMs: percentile(totals, 95),
    avgTotalMs: okRows.length ? Math.round(totals.reduce((a, b) => a + b, 0) / okRows.length) : 0,
    avgAsrMs: okRows.length ? Math.round(okRows.reduce((a, r) => a + (r.timings?.asrMs || 0), 0) / okRows.length) : 0,
    avgMtMs: okRows.length ? Math.round(okRows.reduce((a, r) => a + (r.timings?.mtMs || 0), 0) / okRows.length) : 0,
    avgTtsMs: okRows.length ? Math.round(okRows.reduce((a, r) => a + (r.timings?.ttsMs || 0), 0) / okRows.length) : 0,
    byDirection: byDir,
  };
}

function compareReports() {
  const bPath = path.join(ROOT, 'research', 'benchmark_v24_baseline.json');
  const aPath = path.join(ROOT, 'research', 'benchmark_v24_after.json');
  const b = JSON.parse(fs.readFileSync(bPath, 'utf8'));
  const a = JSON.parse(fs.readFileSync(aPath, 'utf8'));
  const comp = {
    generatedAt: new Date().toISOString(),
    baselinePhase: b.phase,
    afterPhase: a.phase,
    summaryDelta: {
      werPctDelta: Number((a.summary.overallWerPct - b.summary.overallWerPct).toFixed(2)),
      cerPctDelta: Number((a.summary.overallCerPct - b.summary.overallCerPct).toFixed(2)),
      chrfDelta: Number((a.summary.overallChrF - b.summary.overallChrF).toFixed(2)),
      termRecallPctDelta: Number((a.summary.overallTermRecallPct - b.summary.overallTermRecallPct).toFixed(2)),
      criticalErrorsDelta: a.summary.overallCriticalErrors - b.summary.overallCriticalErrors,
      kbHitsDelta: Number((a.summary.avgKbHits - b.summary.avgKbHits).toFixed(2)),
      silenceEdgeMsDelta: a.summary.avgSilenceEdgeMs - b.summary.avgSilenceEdgeMs,
      apiCallsDelta: a.summary.totalApiCalls - b.summary.totalApiCalls,
      p50TotalMsDelta: a.summary.p50TotalMs - b.summary.p50TotalMs,
      p95TotalMsDelta: a.summary.p95TotalMs - b.summary.p95TotalMs,
      avgTotalMsDelta: a.summary.avgTotalMs - b.summary.avgTotalMs,
    },
    baselineSummary: b.summary,
    afterSummary: a.summary,
  };
  const out = path.join(ROOT, 'research', 'benchmark_v24_comparison.json');
  fs.writeFileSync(out, JSON.stringify(comp, null, 2), 'utf8');
  console.log('\n=== V2.4 BEFORE vs AFTER COMPARISON ===');
  console.log(`WER:        ${b.summary.overallWerPct}% -> ${a.summary.overallWerPct}% (${comp.summaryDelta.werPctDelta >= 0 ? '+' : ''}${comp.summaryDelta.werPctDelta} pp)`);
  console.log(`CER:        ${b.summary.overallCerPct}% -> ${a.summary.overallCerPct}% (${comp.summaryDelta.cerPctDelta >= 0 ? '+' : ''}${comp.summaryDelta.cerPctDelta} pp)`);
  console.log(`chrF-6:     ${b.summary.overallChrF} -> ${a.summary.overallChrF} (${comp.summaryDelta.chrfDelta >= 0 ? '+' : ''}${comp.summaryDelta.chrfDelta})`);
  console.log(`TermRec:    ${b.summary.overallTermRecallPct}% -> ${a.summary.overallTermRecallPct}% (${comp.summaryDelta.termRecallPctDelta >= 0 ? '+' : ''}${comp.summaryDelta.termRecallPctDelta} pp)`);
  console.log(`AvgKBHits:  ${b.summary.avgKbHits} -> ${a.summary.avgKbHits}`);
  console.log(`EdgeSilMs:  ${b.summary.avgSilenceEdgeMs}ms -> ${a.summary.avgSilenceEdgeMs}ms`);
  console.log(`API Calls:  ${b.summary.totalApiCalls} -> ${a.summary.totalApiCalls}`);
  console.log(`AvgTotal:   ${b.summary.avgTotalMs}ms -> ${a.summary.avgTotalMs}ms | P50: ${b.summary.p50TotalMs}ms -> ${a.summary.p50TotalMs}ms | P95: ${b.summary.p95TotalMs}ms -> ${a.summary.p95TotalMs}ms`);
  console.log(`Saved: ${out}`);
}

async function runPhase(phase) {
  const config = loadConfig();
  if (!config.geminiApiKey) throw new Error('GEMINI_API_KEY missing in .env');

  const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'research', 'v24_benchmark_corpus.json'), 'utf8'));
  const kbRetriever = new IslamicKBRetriever(path.join(ROOT, 'knowledge-base'));
  const ttsService = new LocalTtsService(ROOT);
  const outAudioDir = path.join(ROOT, 'test-artifacts', `v24_${phase}`);
  fs.mkdirSync(outAudioDir, { recursive: true });

  const paceMs = Number(argVal('--pace-ms', '4600'));
  const rows = [];
  const prevBySample = new Map();
  let sessionGlossary = [];
  let apiCallsTotal = 0;

  // Instrument fetchImpl to count actual upstream Gemini HTTP calls accurately
  const countedFetch = async (url, opts) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      if (apiCallsTotal > 0) await new Promise((r) => setTimeout(r, paceMs));
      apiCallsTotal += 1;
    }
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const r = await fetch(url, opts);
      if ((r.status === 429 || r.status === 503) && attempt < 3) {
        await new Promise((res) => setTimeout(res, 6000 * attempt));
        continue;
      }
      return r;
    }
    return fetch(url, opts);
  };

  try {
    for (const sample of corpus.samples) {
      const tPrep = performance.now();
      const pcm = loadPcm16k(sample);
      const inputRms = computePcm16Rms(pcm);
      const audioPrepMs = Math.round(performance.now() - tPrep);
      const voiceId = sample.target_lang === 'bn' ? 'piper_bn_spk0' : 'kokoro_en_george';
      const callsBefore = apiCallsTotal;

      const prevRow = sample.previous_sample_id ? prevBySample.get(sample.previous_sample_id) : null;
      const rollingSource = prevRow?.sourceTranscript ? [prevRow.sourceTranscript] : [];
      const rollingTarget = prevRow?.translation ? [prevRow.translation] : [];
      if (!sample.previous_sample_id) sessionGlossary = [];

      console.log(`[${phase}] ${sample.id} (${sample.direction}, ${sample.condition})...`);
      try {
        const res = await runModularChunkTranslation({
          pcm16kBase64: pcm.toString('base64'),
          sourceLanguage: sample.source_lang,
          targetLanguage: sample.target_lang,
          voiceId,
          speed: 1.0,
          rollingArabicContext: rollingSource,
          rollingSourceContext: rollingSource,
          rollingTargetContext: rollingTarget,
          sessionGlossary,
          config,
          kbRetriever,
          ttsService,
          fetchImpl: countedFetch,
        });

        const sourceTranscript = res.sourceTranscript || res.arabic || '';
        const translation = res.translation || '';
        const { wer, cer } = computeWerCer(sample.reference_transcript, sourceTranscript);
        const chrf = computeChrF(sample.reference_translation, translation);
        const rec = scoreMustInclude(translation, sample.must_include);
        const lowTr = translation.normalize('NFC').toLowerCase();
        const forbiddenHits = (sample.forbidden || []).filter((f) => lowTr.includes(String(f).normalize('NFC').toLowerCase()));

        let ttsMetrics = null;
        let wavPath = null;
        if (res.audioBase64) {
          const wavBuf = Buffer.from(res.audioBase64, 'base64');
          wavPath = path.join(outAudioDir, `${sample.id}.wav`);
          fs.writeFileSync(wavPath, wavBuf);
          ttsMetrics = measureWav(wavBuf);
          ttsMetrics.rtf = ttsMetrics.durationSec > 0 ? Number(((res.timings.ttsMs / 1000) / ttsMetrics.durationSec).toFixed(3)) : 0;
        }

        if (Array.isArray(res.sessionGlossary)) sessionGlossary = res.sessionGlossary;

        const row = {
          id: sample.id,
          direction: sample.direction,
          condition: sample.condition,
          sourceLang: sample.source_lang,
          targetLang: sample.target_lang,
          detectedLanguage: res.detectedLanguage || 'unknown',
          refinementTriggered: Boolean(res.refinementTriggered),
          inputRms: Number(inputRms.toFixed(4)),
          audioPrepMs,
          apiCalls: apiCallsTotal - callsBefore,
          skippedSilent: Boolean(res.skippedSilent),
          blocked: Boolean(res.blocked),
          referenceTranscript: sample.reference_transcript,
          sourceTranscript,
          referenceTranslation: sample.reference_translation,
          translation,
          wer,
          cer,
          chrf,
          termHit: rec.hit,
          termTotal: rec.total,
          missedTerms: rec.missed,
          forbiddenHits,
          kbHitsCount: Array.isArray(res.kbHits) ? res.kbHits.length : 0,
          kbHitIds: Array.isArray(res.kbHits) ? res.kbHits.slice(0, 6).map((h) => h.id) : [],
          safety: {
            status: res.safety?.status || 'UNKNOWN',
            criticalCount: res.safety?.criticalCount || 0,
            criticalErrors: res.safety?.criticalErrors || [],
            warnings: res.safety?.warnings || [],
          },
          ttsVoice: voiceId,
          wavPath: wavPath ? path.relative(ROOT, wavPath).replace(/\\/g, '/') : null,
          ttsMetrics,
          timings: {
            audioPrepMs,
            ...(res.timings || {}),
            totalWithPrepMs: (res.timings?.totalMs || 0) + audioPrepMs,
          },
        };
        prevBySample.set(sample.id, row);
        rows.push(row);
        console.log(
          `  WER=${(wer * 100).toFixed(1)}% CER=${(cer * 100).toFixed(1)}% chrF=${chrf} Terms=${rec.hit}/${rec.total} KB=${row.kbHitsCount} calls=${row.apiCalls} total=${row.timings.totalMs}ms tts=${row.timings.ttsMs}ms`
        );
      } catch (err) {
        rows.push({
          id: sample.id,
          direction: sample.direction,
          condition: sample.condition,
          error: err.message,
          apiCalls: apiCallsTotal - callsBefore,
        });
        console.log(`  ERROR: ${err.message}`);
      }
    }

    // Also measure 2 cloud Gemini 3.8 Studio Male TTS samples (1 EN, 1 BN) for TTS comparison
    const cloudSamples = [
      { id: 'cloud_tts_en_charon', lang: 'en', text: 'In 2026 our Dhaka team streamed 16 kHz audio over WebSocket and returned 24 kHz voice output with 95% reliability.' },
      { id: 'cloud_tts_bn_charon', lang: 'bn', text: 'কিতাবুত তাওহীদের এই দারসে শাইখ আব্দুর রাজ্জাক আল-বদর ইবনু তাইমিয়্যাহর উদ্ধৃতি দিয়ে তাওহীদ, শিরক, আকীদা এবং সুন্নাহ ব্যাখ্যা করেছেন।' },
    ];
    const cloudTtsResults = [];
    for (const cs of cloudSamples) {
      const t0 = performance.now();
      try {
        const res = await runModularChunkTranslation({
          pcm16kBase64: loadPcm16k(corpus.samples.find((s) => s.id === (cs.lang === 'en' ? 'en_03_fast_technical' : 'en_04_noisy_islamic'))).toString('base64'),
          sourceLanguage: 'en',
          targetLanguage: cs.lang,
          voiceId: 'gemini_charon',
          config,
          kbRetriever,
          ttsService,
          fetchImpl: countedFetch,
        });
        if (res.audioBase64) {
          const wavBuf = Buffer.from(res.audioBase64, 'base64');
          const outWav = path.join(outAudioDir, `${cs.id}.wav`);
          fs.writeFileSync(outWav, wavBuf);
          cloudTtsResults.push({
            id: cs.id,
            voiceId: 'gemini_charon',
            lang: cs.lang,
            translation: res.translation,
            ttsMs: res.timings?.ttsMs || 0,
            totalMs: Math.round(performance.now() - t0),
            wavPath: path.relative(ROOT, outWav).replace(/\\/g, '/'),
            ttsMetrics: measureWav(wavBuf),
          });
          console.log(`  [cloudTTS] ${cs.id}: tts=${res.timings?.ttsMs}ms dur=${measureWav(wavBuf)?.durationSec}s`);
        }
      } catch (err) {
        cloudTtsResults.push({ id: cs.id, error: err.message });
      }
    }

    const report = {
      phase,
      generatedAt: new Date().toISOString(),
      model: process.env.DARSVOICE_MODULAR_FLASH_MODEL || 'gemini-3.5-flash-lite',
      ttsModel: process.env.DARSVOICE_GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
      budgetUsd: 0,
      kbCounts: {
        books: kbRetriever.books.length,
        scholars: kbRetriever.scholars.length,
        glossary: kbRetriever.glossary.length,
        bnEnTerms: Array.isArray(kbRetriever.bnEnTerms) ? kbRetriever.bnEnTerms.length : 0,
        totalDocuments: kbRetriever.documents.length,
      },
      summary: summarize(rows),
      cloudTtsComparison: cloudTtsResults,
      samples: rows,
    };
    const outPath = path.join(ROOT, 'research', `benchmark_v24_${phase}.json`);
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\nSaved ${outPath}`);
    console.log(JSON.stringify(report.summary, null, 2));
  } finally {
    if (typeof ttsService.close === 'function') await ttsService.close();
  }
}

if (process.argv.includes('--compare')) {
  compareReports();
} else {
  const phase = argVal('--phase', 'baseline');
  runPhase(phase).catch((err) => {
    console.error('Benchmark failed:', err);
    process.exit(1);
  });
}
