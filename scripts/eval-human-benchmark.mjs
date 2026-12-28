/**
 * Human-Reviewed Benchmark Evaluation (Track 2).
 *
 * Evaluates real KB-grounded Mode B translation (EN & BN) across all 8 verified
 * segments in `research/benchmark_dataset.json`, reporting SEPARATELY:
 *   - Terminology Recall
 *   - Critical-Term / Reversal Accuracy
 *   - Negation Preservation
 *   - Semantic Fidelity (manual-review-ready JSON + human reference pairing)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.mjs';
import { IslamicKBRetriever } from '../server/kb-retriever.mjs';
import { evaluateSegmentSafety } from '../server/safety-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cfg = loadConfig();
const kb = new IslamicKBRetriever(path.join(rootDir, 'knowledge-base'));
const ds = JSON.parse(fs.readFileSync(path.join(rootDir, 'research', 'benchmark_dataset.json'), 'utf8'));
const MODEL = (process.env.DARSVOICE_MODULAR_FLASH_MODEL || 'gemini-3.5-flash-lite').trim();

async function translateSegment(arabic, lang) {
  const hints = kb.formatCompactContext(arabic, lang, 8);
  const srcBook = kb.identifySourceBook(arabic);
  const targetName = lang === 'bn' ? 'natural, dignified, formal Bangladeshi Bengali (বাংলা)' : 'clear, dignified, formal English';
  const prompt = [
    `Translate this classical Arabic Islamic lecture segment into ${targetName}.`,
    'Rules: Translate strictly what is said. Do not invent verse numbers or commentary. Preserve negations and technical Islamic terms accurately.',
    srcBook.identified ? `Source Book: ${srcBook.book.english_title}` : '',
    hints,
    `Arabic:\n${arabic}`,
    'Return JSON: {"translation": string}',
  ].filter(Boolean).join('\n');

  let res;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiApiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      }
    );
    if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 3) break;
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  const txt = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '{}';
  const cleaned = txt.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned).translation || '';
  } catch {
    const m = cleaned.match(/"translation"\s*:\s*"((?:\\.|[^"\\])*)"/);
    return m ? JSON.parse(`"${m[1]}"`) : '';
  }
}

function scoreMustInclude(text, groups) {
  const low = String(text || '').normalize('NFC').toLowerCase();
  if (!groups || groups.length === 0) return { hit: 0, total: 0, missed: [] };
  let hit = 0;
  const missed = [];
  for (const g of groups) {
    if (g.some((variant) => low.includes(variant.normalize('NFC').toLowerCase()))) hit += 1;
    else missed.push(g[0]);
  }
  return { hit, total: groups.length, missed };
}

const out = {
  date: new Date().toISOString(),
  model: MODEL,
  kbCounts: { books: kb.books.length, scholars: kb.scholars.length, glossary: kb.glossary.length, total: kb.documents.length },
  languages: {},
};

const segments = ds.text_translation_segments || [];
for (const lang of ['en', 'bn']) {
  let termHit = 0;
  let termTotal = 0;
  let criticalCount = 0;
  let negationWarnings = 0;
  const rows = [];

  for (const seg of segments) {
    if (rows.length > 0 || lang === 'bn') {
      await new Promise((r) => setTimeout(r, 5200));
    }
    const t0 = Date.now();
    const translation = await translateSegment(seg.arabic, lang);
    const ms = Date.now() - t0;
    const safety = evaluateSegmentSafety({ arabic: seg.arabic, translation, targetLanguage: lang });
    const must = lang === 'bn' ? seg.must_include_bn : seg.must_include_en;
    const rec = scoreMustInclude(translation, must);
    termHit += rec.hit;
    termTotal += rec.total;
    criticalCount += safety.criticalCount;
    negationWarnings += safety.warnings.filter((w) => w.startsWith('NEGATION_INVERSION_RISK')).length;

    rows.push({
      id: seg.id,
      category: seg.category,
      latencyMs: ms,
      terminologyHit: rec.hit,
      terminologyTotal: rec.total,
      missedTerms: rec.missed,
      safetyStatus: safety.status,
      criticalErrors: safety.criticalErrors,
      warnings: safety.warnings,
      translation,
      humanReference: lang === 'bn' ? seg.reference_bn : seg.reference_en,
    });
    console.log(`[${lang.toUpperCase()}] ${seg.id}: ${rec.hit}/${rec.total} terms | ${safety.status} | ${ms} ms`);
  }

  out.languages[lang] = {
    segmentsEvaluated: rows.length,
    terminologyRecallPct: termTotal ? Number(((termHit / termTotal) * 100).toFixed(2)) : 0,
    criticalErrorsTotal: criticalCount,
    negationWarningsTotal: negationWarnings,
    avgLatencyMs: Math.round(rows.reduce((a, r) => a + r.latencyMs, 0) / Math.max(1, rows.length)),
    note: 'Terminology recall and safety gate are automated checks; semantic fidelity requires human review against humanReference.',
    segments: rows,
  };
}

const outDir = path.join(rootDir, 'test-artifacts', 'production_qa');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'benchmark_eval_v2.json');
fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
console.log(`\nSaved benchmark report: ${outFile}`);
console.log('EN recall:', out.languages.en.terminologyRecallPct + '%', '| critical:', out.languages.en.criticalErrorsTotal, '| negation warnings:', out.languages.en.negationWarningsTotal);
console.log('BN recall:', out.languages.bn.terminologyRecallPct + '%', '| critical:', out.languages.bn.criticalErrorsTotal, '| negation warnings:', out.languages.bn.negationWarningsTotal);
