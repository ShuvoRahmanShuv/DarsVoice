/**
 * Human-Reviewed Benchmark Evaluation — DarsVoice 2.2 (BEFORE vs AFTER).
 *
 * Compares:
 *   - BEFORE (v2.1 baseline): loads verified 8-segment results from
 *     test-artifacts/production_qa/benchmark_eval_v2.json, and measures the
 *     4 newly added v2.2 segments (`seg_09`..`seg_12`) with the v2.1 prompt.
 *   - AFTER (v2.2 upgrade): runs all 12 verified segments using the upgraded
 *     Nida-Taber/Baker prompt rules (`buildModularTranslationRules`), dual
 *     rolling context (`rollingArabicContext` + `rollingTargetContext`),
 *     boundary-overlap deduplication, and expanded safety gate
 *     (`UNSPOKEN_GRADE_INSERTED` + `NUMERAL_DRIFT_RISK`).
 *
 * Paced at 5.2s between calls to stay strictly within the $0.00 Gemini Free Tier
 * 15 RPM limit on `gemini-3.5-flash-lite`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.mjs';
import { IslamicKBRetriever } from '../server/kb-retriever.mjs';
import { evaluateSegmentSafety } from '../server/safety-gate.mjs';
import { buildModularTranslationRules } from '../server/prompts.mjs';
import { deduplicateBoundaryOverlap } from '../server/text-continuity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cfg = loadConfig();
const kb = new IslamicKBRetriever(path.join(rootDir, 'knowledge-base'));
const ds = JSON.parse(fs.readFileSync(path.join(rootDir, 'research', 'benchmark_dataset.json'), 'utf8'));
const MODEL = (process.env.DARSVOICE_MODULAR_FLASH_MODEL || 'gemini-3.5-flash-lite').trim();
const v21BaselinePath = path.join(rootDir, 'test-artifacts', 'production_qa', 'benchmark_eval_v2.json');
const v21Baseline = fs.existsSync(v21BaselinePath) ? JSON.parse(fs.readFileSync(v21BaselinePath, 'utf8')) : null;

async function callMtPrompt(prompt, systemInstruction) {
  let res;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiApiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      }
    );
    if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 3) break;
    await new Promise((r) => setTimeout(r, 2500 * attempt));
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

async function translateLegacyV21(seg, lang) {
  const hints = kb.formatCompactContext(seg.arabic, lang, 8);
  const srcBook = kb.identifySourceBook(seg.arabic);
  const targetName = lang === 'bn' ? 'natural, dignified, formal Bangladeshi Bengali (বাংলা)' : 'clear, dignified, formal English';
  const prompt = [
    `Translate this classical Arabic Islamic lecture segment into ${targetName}.`,
    'Rules: Translate strictly what is said. Do not invent verse numbers or commentary. Preserve negations and technical Islamic terms accurately.',
    srcBook.identified ? `Source Book: ${srcBook.book.english_title}` : '',
    hints,
    `Arabic:\n${seg.arabic}`,
    'Return JSON: {"translation": string}',
  ].filter(Boolean).join('\n');
  return callMtPrompt(prompt, null);
}

async function translateV22(seg, lang) {
  const hints = kb.formatCompactContext(seg.arabic, lang, 8);
  const srcBook = kb.identifySourceBook(seg.arabic);
  const targetName = lang === 'bn' ? 'natural, dignified, formal Bangladeshi Bengali (বাংলা)' : 'clear, dignified, formal English';
  const prevTarget = lang === 'bn' ? seg.previous_bn : seg.previous_en;
  const prompt = [
    `Translate the following classical Arabic Islamic lecture excerpt into ${targetName}.`,
    'Rules:',
    ...buildModularTranslationRules(lang),
    seg.previous_arabic ? `Previous Arabic context (for pronoun/sentence continuity ONLY — do not re-translate): ${seg.previous_arabic}` : '',
    prevTarget ? `Previous ${lang.toUpperCase()} translation context (maintain consistent terminology & tone ONLY — do not repeat): ${prevTarget}` : '',
    srcBook.identified ? `Lecture Source Book: ${srcBook.book.english_title} (${srcBook.book.arabic_title}).` : '',
    hints,
    `Current Arabic utterance to translate:\n${seg.arabic}`,
    'Return strict JSON: {"translation": string}',
  ].filter(Boolean).join('\n');
  const raw = await callMtPrompt(
    prompt,
    'You are an exact, faithful Islamic Dars translator specializing in classical Arabic Aqeedah, Hadith, Tafsir, Fiqh, and grammar. Never invent missing text, Hadith grades, verse citations, or doctrinal commentary.'
  );
  return deduplicateBoundaryOverlap(prevTarget || '', raw).text;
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

function summarizeRows(rows) {
  const termHit = rows.reduce((a, r) => a + r.terminologyHit, 0);
  const termTotal = rows.reduce((a, r) => a + r.terminologyTotal, 0);
  const criticalErrorsTotal = rows.reduce((a, r) => a + (r.criticalErrors?.length || 0), 0);
  const unspokenGradesTotal = rows.reduce((a, r) => a + (r.criticalErrors || []).filter((e) => e.startsWith('UNSPOKEN_GRADE_INSERTED')).length, 0);
  const numeralWarningsTotal = rows.reduce((a, r) => a + (r.warnings || []).filter((w) => w.startsWith('NUMERAL_DRIFT_RISK')).length, 0);
  const negationWarningsTotal = rows.reduce((a, r) => a + (r.warnings || []).filter((w) => w.startsWith('NEGATION_INVERSION_RISK')).length, 0);
  const avgLatencyMs = Math.round(rows.reduce((a, r) => a + r.latencyMs, 0) / Math.max(1, rows.length));
  return {
    segmentsEvaluated: rows.length,
    terminologyHit: termHit,
    terminologyTotal: termTotal,
    terminologyRecallPct: termTotal ? Number(((termHit / termTotal) * 100).toFixed(2)) : 0,
    criticalErrorsTotal,
    unspokenGradesTotal,
    numeralWarningsTotal,
    negationWarningsTotal,
    avgLatencyMs,
  };
}

function evalRow(seg, lang, translation, latencyMs) {
  const safety = evaluateSegmentSafety({ arabic: seg.arabic, translation, targetLanguage: lang });
  const must = lang === 'bn' ? seg.must_include_bn : seg.must_include_en;
  const rec = scoreMustInclude(translation, must);
  return {
    id: seg.id,
    category: seg.category,
    latencyMs,
    terminologyHit: rec.hit,
    terminologyTotal: rec.total,
    missedTerms: rec.missed,
    safetyStatus: safety.status,
    criticalErrors: safety.criticalErrors,
    warnings: safety.warnings,
    translation,
    humanReference: lang === 'bn' ? seg.reference_bn : seg.reference_en,
  };
}

const segments = ds.text_translation_segments || [];
const newSegments = segments.slice(8);
const pace = () => new Promise((r) => setTimeout(r, 5200));

const results = {
  date: new Date().toISOString(),
  model: MODEL,
  budgetUsd: 0,
  pacingSeconds: 5.2,
  kbCounts: { books: kb.books.length, scholars: kb.scholars.length, glossary: kb.glossary.length, total: kb.documents.length },
  before_v21: {},
  after_v22: {},
  deltas_12seg: {},
  note: 'Automated terminology recall and safety-gate checks complement human reference review; they do not guarantee 100% semantic accuracy.',
};

let apiCallsMade = 0;
for (const lang of ['en', 'bn']) {
  const beforeRows = [];
  const cached8 = v21Baseline?.languages?.[lang]?.segments || [];
  for (let i = 0; i < Math.min(8, cached8.length); i += 1) {
    const c = cached8[i];
    const seg = segments.find((s) => s.id === c.id);
    if (seg) beforeRows.push(evalRow(seg, lang, c.translation, c.latencyMs));
  }
  for (const seg of newSegments) {
    if (apiCallsMade > 0) await pace();
    const t0 = Date.now();
    const tr = await translateLegacyV21(seg, lang);
    apiCallsMade += 1;
    const row = evalRow(seg, lang, tr, Date.now() - t0);
    beforeRows.push(row);
    console.log(`[BEFORE ${lang.toUpperCase()}] ${seg.id}: ${row.terminologyHit}/${row.terminologyTotal} | ${row.safetyStatus} | ${row.latencyMs} ms`);
  }

  const afterRows = [];
  for (const seg of segments) {
    if (apiCallsMade > 0) await pace();
    const t0 = Date.now();
    const tr = await translateV22(seg, lang);
    apiCallsMade += 1;
    const row = evalRow(seg, lang, tr, Date.now() - t0);
    afterRows.push(row);
    console.log(`[AFTER  ${lang.toUpperCase()}] ${seg.id}: ${row.terminologyHit}/${row.terminologyTotal} | ${row.safetyStatus} | ${row.latencyMs} ms`);
  }

  const before8 = summarizeRows(beforeRows.slice(0, 8));
  const after8 = summarizeRows(afterRows.slice(0, 8));
  const before12 = summarizeRows(beforeRows);
  const after12 = summarizeRows(afterRows);

  results.before_v21[lang] = { summary8: before8, summary12: before12, segments: beforeRows };
  results.after_v22[lang] = { summary8: after8, summary12: after12, segments: afterRows };
  results.deltas_12seg[lang] = {
    recallPctDelta: Number((after12.terminologyRecallPct - before12.terminologyRecallPct).toFixed(2)),
    criticalErrorsDelta: after12.criticalErrorsTotal - before12.criticalErrorsTotal,
    unspokenGradesDelta: after12.unspokenGradesTotal - before12.unspokenGradesTotal,
    numeralWarningsDelta: after12.numeralWarningsTotal - before12.numeralWarningsTotal,
    negationWarningsDelta: after12.negationWarningsTotal - before12.negationWarningsTotal,
    avgLatencyMsDelta: after12.avgLatencyMs - before12.avgLatencyMs,
  };
}

results.totalApiCalls = apiCallsMade;
const outFile = path.join(rootDir, 'research', 'benchmark_v22_results.json');
fs.writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8');
console.log(`\nSaved v2.2 benchmark results: ${outFile} (${apiCallsMade} API calls)`);
for (const lang of ['en', 'bn']) {
  const b = results.before_v21[lang].summary12;
  const a = results.after_v22[lang].summary12;
  console.log(`${lang.toUpperCase()} 12-seg: ${b.terminologyRecallPct}% -> ${a.terminologyRecallPct}% | crit ${b.criticalErrorsTotal} -> ${a.criticalErrorsTotal} | grades ${b.unspokenGradesTotal} -> ${a.unspokenGradesTotal} | numerals ${b.numeralWarningsTotal} -> ${a.numeralWarningsTotal} | neg ${b.negationWarningsTotal} -> ${a.negationWarningsTotal}`);
}
