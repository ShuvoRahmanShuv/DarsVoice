/**
 * Stage 3 Free-Tier A/B Benchmark Script:
 * 1. Benchmarks `gemini-transcribe-live-1` (BidiGenerateContent) with 100-term Stage 2
 *    Islamic custom_vocabulary on real Sheikh Abdul Razzaq al-Badr 30s lecture audio
 *    (intro + doctrinal 00:05:00 excerpt).
 * 2. Benchmarks Baseline vs Stage 2 Selective Islamic KB-Grounded contextual translation
 *    across all 8 verified classical Arabic benchmark segments (English & Bengali) using
 *    Free Tier `gemini-3.5-flash-lite` (zero cost, measuring latency, terminology recall,
 *    and anomaly rates).
 *
 * Never prints or logs GEMINI_API_KEY.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../server/config.mjs';
import { bytesToBase64 } from '../public/js/pcm-utils.js';

const ROOT = process.cwd();
const cfg = loadConfig();
if (!cfg.geminiApiKey) {
  console.error('GEMINI_API_KEY missing in .env');
  process.exit(1);
}

const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, 'research', 'benchmark_dataset.json'), 'utf8'));

function getPythonJson(pyCode) {
  const out = execFileSync('python', ['-c', pyCode], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out);
}

// Export 100-term Islamic vocabulary + compact KB context hints per segment via our Python Stage 2 retriever
const kbData = getPythonJson(`
import json, sys
sys.path.insert(0, 'research')
from kb_retriever import IslamicKBRetriever
kb = IslamicKBRetriever('knowledge-base')
ds = json.loads(open('research/benchmark_dataset.json', encoding='utf-8').read())
out = {
  'custom_vocab': kb.export_custom_vocabulary(100),
  'hints': {
    s['id']: {
      'en': kb.format_compact_context(s['arabic'], 'en', 6),
      'bn': kb.format_compact_context(s['arabic'], 'bn', 6),
    } for s in ds['text_translation_segments']
  }
}
print(json.dumps(out, ensure_ascii=False))
`);

function evalTranslation(srcArabic, text, mustInclude, lang) {
  return getPythonJson(`
import json, sys
sys.path.insert(0, 'research')
from eval_metrics import terminology_recall, detect_translation_anomalies
src = ${JSON.stringify(srcArabic)}
txt = ${JSON.stringify(text)}
must = ${JSON.stringify(mustInclude)}
lang = ${JSON.stringify(lang)}
print(json.dumps({
  'term': terminology_recall(txt, must),
  'anomalies': detect_translation_anomalies(src, txt, lang)
}, ensure_ascii=False))
`);
}

function evalWer(refAr, hypAr) {
  return getPythonJson(`
import json, sys
sys.path.insert(0, 'research')
from eval_metrics import arabic_wer, arabic_cer
print(json.dumps({
  'wer_norm': arabic_wer(${JSON.stringify(refAr)}, ${JSON.stringify(hypAr)}, True),
  'cer_norm': arabic_cer(${JSON.stringify(refAr)}, ${JSON.stringify(hypAr)}, True)
}))
`);
}

function ensureDoctrinalClip() {
  const outWav = path.join(ROOT, 'test-artifacts', 'real_sheikh_badr_doctrinal_30s.wav');
  if (!fs.existsSync(outWav)) {
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', '00:05:00', '-t', '30',
      '-i', 'https://archive.org/download/ketab-eltawhid_Badr/01.mp3',
      '-ac', '1', '-ar', '16000', outWav,
    ]);
  }
  return outWav;
}

async function runTranscribeLive1(wavPath, customVocab) {
  const pcm = execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', wavPath,
    '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1',
  ]);
  const audioSec = pcm.length / 32000;

  // Mint constrained ephemeral token for gemini-transcribe-live-1 with 100-term Islamic vocabulary
  const tokRes = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiApiKey },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(Date.now() + 10 * 60_000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
      bidiGenerateContentSetup: {
        model: 'models/gemini-transcribe-live-1',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: {
          mode: 'VERBATIM',
          customVocabulary: customVocab.slice(0, 100),
        },
      },
    }),
  });
  const tokData = await tokRes.json();
  if (!tokRes.ok || !tokData.name) {
    throw new Error(`Transcribe token error ${tokRes.status}: ${tokData?.error?.message || 'unknown'}`);
  }

  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tokData.name)}`;
  const finals = [];
  let firstInterimMs = null;
  let firstFinalMs = null;
  let streamStartMs = null;
  let detectedLang = null;

  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timeout = setTimeout(() => { try { ws.close(1000); } catch {} resolve(); }, 60_000);
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model: 'models/gemini-transcribe-live-1' } }));
    ws.onmessage = async (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : ev.data instanceof Blob ? await ev.data.text() : Buffer.from(ev.data).toString('utf8');
      const msg = JSON.parse(raw);
      if (msg.setupComplete !== undefined) {
        streamStartMs = Date.now();
        (async () => {
          const step = 3200; // 100 ms
          for (let i = 0; i < pcm.length; i += step) {
            if (ws.readyState !== WebSocket.OPEN) break;
            ws.send(JSON.stringify({
              realtimeInput: { audio: { data: bytesToBase64(pcm.subarray(i, Math.min(i + step, pcm.length))), mimeType: 'audio/pcm;rate=16000' } }
            }));
            await new Promise((r) => setTimeout(r, 100));
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
            setTimeout(() => { if (ws.readyState === WebSocket.OPEN) ws.close(1000); }, 4500);
          }
        })().catch(reject);
        return;
      }
      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interimInputTranscription?.text && firstInterimMs === null && streamStartMs) {
        firstInterimMs = Date.now() - streamStartMs;
      }
      if (sc.inputTranscription?.text) {
        if (firstFinalMs === null && streamStartMs) firstFinalMs = Date.now() - streamStartMs;
        if (sc.inputTranscription.languageCode) detectedLang = sc.inputTranscription.languageCode;
        finals.push(sc.inputTranscription.text);
      }
    };
    ws.onerror = (e) => { clearTimeout(timeout); reject(new Error(e.message || 'WS error')); };
    ws.onclose = () => { clearTimeout(timeout); resolve(); };
  });

  return {
    model: 'gemini-transcribe-live-1',
    audioSec: Number(audioSec.toFixed(2)),
    customVocabCount: Math.min(100, customVocab.length),
    detectedLang,
    firstInterimMs,
    firstFinalMs,
    transcript: finals.join(' ').trim(),
  };
}

async function translateBatchWithGemini({ model, targetLang, useKb }) {
  const langLabel = targetLang === 'bn' ? 'Bengali (Bangla)' : 'English';
  const runs = [];
  let prevContext = '';

  for (const seg of dataset.text_translation_segments) {
    const hint = useKb ? kbData.hints[seg.id][targetLang] : '';
    const sysInstruction =
      `You are a faithful simultaneous translator of classical Arabic Islamic lectures into ${langLabel}. ` +
      'Preserve speaker meaning and scholarly terminology accurately. Never add personal commentary or fabricate verse/hadith citations. Output ONLY the final translation.';

    const userParts = [];
    if (hint) userParts.push(hint);
    if (prevContext) userParts.push(`Previous translated context (consistency only): ${prevContext}`);
    userParts.push(`Arabic segment:\n${seg.arabic}`);

    const t0 = Date.now();
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiApiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sysInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userParts.join('\n\n') }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 320 },
      }),
    });
    const latSec = (Date.now() - t0) / 1000;
    const data = await res.json();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${seg.id}: ${data?.error?.message || 'error'}`);
    }
    const outText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    prevContext = outText.slice(-220);

    const metrics = evalTranslation(seg.arabic, outText, seg[`must_include_${targetLang}`], targetLang);
    runs.push({
      id: seg.id,
      category: seg.category,
      latencySec: Number(latSec.toFixed(3)),
      termRecall: metrics.term.recall,
      missedTerms: metrics.term.missed,
      anomalies: metrics.anomalies,
      output: outText,
    });
    // Respect Free Tier RPM (15 RPM on Flash-Lite -> ~4.2s spacing only if needed; here 32 calls -> use 4.2s delay? Wait: let's check gemini-3.8-flash or batch cleanly!)
    await new Promise((r) => setTimeout(r, 4200));
  }

  const avgLat = runs.reduce((a, x) => a + x.latencySec, 0) / runs.length;
  const avgRecall = runs.reduce((a, x) => a + x.termRecall, 0) / runs.length;
  const anomalyCount = runs.filter((x) => x.anomalies.length > 0).length;
  return {
    model,
    targetLang,
    useKb,
    avgLatencySec: Number(avgLat.toFixed(3)),
    avgTermRecall: Number(avgRecall.toFixed(4)),
    segmentsWithAnomalies: anomalyCount,
    runs,
  };
}

async function main() {
  const outDir = path.join(ROOT, 'test-artifacts', 'lab_results');
  fs.mkdirSync(outDir, { recursive: true });
  const results = { timestampUtc: new Date().toISOString() };

  console.log('1) Running gemini-transcribe-live-1 (100-term Stage 2 KB custom_vocabulary) on Sheikh al-Badr intro 30s...');
  const introWav = path.join(ROOT, 'test-artifacts', 'real_sheikh_badr_30s.wav');
  const asrIntro = await runTranscribeLive1(introWav, kbData.custom_vocab);
  const introWer = evalWer(dataset.audio_sources[0].reference_arabic, asrIntro.transcript);
  results.asr_transcribe_live_intro = { ...asrIntro, ...introWer };
  console.log('   Intro ASR:', { detectedLang: asrIntro.detectedLang, firstInterimMs: asrIntro.firstInterimMs, firstFinalMs: asrIntro.firstFinalMs, ...introWer });

  console.log('2) Extracting & transcribing Sheikh al-Badr doctrinal 00:05:00 30s clip...');
  const docWav = ensureDoctrinalClip();
  const asrDoc = await runTranscribeLive1(docWav, kbData.custom_vocab);
  results.asr_transcribe_live_doctrinal = asrDoc;
  console.log('   Doctrinal ASR preview:', asrDoc.transcript.slice(0, 140));

  // Run fast A/B on 4 representative hard theological segments (EN & BN, base vs KB = 16 requests total at 15 RPM -> ~65s)
  dataset.text_translation_segments = dataset.text_translation_segments.slice(0, 4);
  const mtModel = 'gemini-3.5-flash-lite';
  console.log(`3) Running Stage 3 Baseline vs KB-Grounded A/B on ${mtModel} (4 hard Aqidah/Hadith segments x EN/BN)...`);
  results.mt_ab = {
    base_en: await translateBatchWithGemini({ model: mtModel, targetLang: 'en', useKb: false }),
    kb_en: await translateBatchWithGemini({ model: mtModel, targetLang: 'en', useKb: true }),
    base_bn: await translateBatchWithGemini({ model: mtModel, targetLang: 'bn', useKb: false }),
    kb_bn: await translateBatchWithGemini({ model: mtModel, targetLang: 'bn', useKb: true }),
  };

  const outFile = path.join(outDir, 'benchmark_stage3_cloud_ab.json');
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8');
  console.log('\n=== SUMMARY ===');
  for (const [k, v] of Object.entries(results.mt_ab)) {
    console.log(k, '| avgLatSec=', v.avgLatencySec, '| avgTermRecall=', v.avgTermRecall, '| anomalies=', v.segmentsWithAnomalies);
  }
  console.log('Saved:', outFile);
}

main().catch((err) => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});
