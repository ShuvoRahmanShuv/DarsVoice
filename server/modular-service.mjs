/**
 * DarsVoice — Mode B Real Modular Translation Service (Node.js & Cloudflare compatible core).
 *
 * Pipeline:
 *   16 kHz Int16 LE mono PCM audio
 *     -> Silence RMS gate (never fabricates translation from silence)
 *     -> Pass 1: Classical Arabic ASR (`gemini-3.5-flash-lite` or optional `LOCAL_MODULAR_URL`)
 *     -> Stage 2: Selective Islamic Knowledge Base Retrieval (source-book prioritized)
 *     -> Pass 2: KB-Grounded EN/BN Translation (rolling Arabic context, zero commentary)
 *     -> Stage 3: Theological Safety Gate (blocks critical doctrinal reversals BEFORE TTS!)
 *     -> Stage 4: Verified Male-Only TTS:
 *          - Cloud Studio (`gemini-3.8-flash-lite-tts` 24 kHz WAV: Charon/Orus/Alnilam/Algieba/Fenrir/Puck)
 *          - OR Local Open-Weight ONNX Male TTS (`server/local-tts-service.mjs`)
 *
 * Permanent API keys remain strictly server-side (or transient in-memory user key header).
 */

import { evaluateSegmentSafety } from './safety-gate.mjs';
import { V1_LOCAL_VOICE_CATALOG, isLoopbackUrl } from './local-tts-service.mjs';
import { buildModularTranslationRules, isValidSourceLanguage } from './prompts.mjs';
import { deduplicateBoundaryOverlap, extractSessionTermLocks } from './text-continuity.mjs';
import { normalizeTextForSpeech } from './tts-text-normalizer.mjs';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
const MODULAR_ASR_MT_MODEL = (process.env.DARSVOICE_MODULAR_FLASH_MODEL || 'gemini-3.5-flash-lite').trim();
const GEMINI_TTS_MODEL = (process.env.DARSVOICE_GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts').trim();
const SILENCE_RMS_THRESHOLD = 0.004;

export const GEMINI_STUDIO_MALE_VOICES = Object.freeze([
  {
    id: 'gemini_charon',
    voiceName: 'Charon',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Charon (Studio)',
    role: 'Calm Deep Scholarly Male',
    label: 'Charon — Calm Deep Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: true,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
  {
    id: 'gemini_orus',
    voiceName: 'Orus',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Orus (Studio)',
    role: 'Firm Measured Male',
    label: 'Orus — Firm Measured Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: true,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
  {
    id: 'gemini_alnilam',
    voiceName: 'Alnilam',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Alnilam (Studio)',
    role: 'Steady Authoritative Male',
    label: 'Alnilam — Steady Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
  {
    id: 'gemini_algieba',
    voiceName: 'Algieba',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Algieba (Studio)',
    role: 'Warm Smooth Male',
    label: 'Algieba — Warm Smooth Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
  {
    id: 'gemini_fenrir',
    voiceName: 'Fenrir',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Fenrir (Studio)',
    role: 'Clear Resonant Male',
    label: 'Fenrir — Clear Resonant Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
  {
    id: 'gemini_puck',
    voiceName: 'Puck',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Puck (Studio)',
    role: 'Clear Neutral Male',
    label: 'Puck — Clear Neutral Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
  },
]);

export function findAllowedMaleVoiceSpec(voiceId, lang) {
  const cloud = GEMINI_STUDIO_MALE_VOICES.find((v) => v.id === voiceId && v.gender === 'male');
  if (cloud) return { ...cloud, kind: 'cloud', effectiveLang: lang };
  const local = V1_LOCAL_VOICE_CATALOG.find((v) => v.id === voiceId && v.gender === 'male');
  if (local) return { ...local, kind: 'local', effectiveLang: local.lang };
  return null;
}

export function buildWavFromPcm16k(pcmBytes, sampleRate = 16000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBytes]);
}

export function computePcm16Rms(pcmBytes) {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  if (sampleCount === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcmBytes.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / sampleCount);
}

function extractBalancedJsonObject(raw) {
  const start = raw.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

function unescapeJsonField(rawInner) {
  try {
    return JSON.parse(`"${rawInner}"`);
  } catch {
    return null;
  }
}

export function parseAndValidateGeminiJson(rawText, expectedSchema = 'asr_mt') {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    const err = new Error('Gemini Flash returned an empty response.');
    err.code = 'EMPTY_MODEL_RESPONSE';
    throw err;
  }

  let obj = null;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    const balanced = extractBalancedJsonObject(cleaned);
    if (balanced) {
      try {
        obj = JSON.parse(balanced);
      } catch {
        obj = null;
      }
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    const trMatch = cleaned.match(/"translation"\s*:\s*"((?:\\.|[^"\\])*)"/);
    const srcMatch = cleaned.match(/"(?:source_transcript|arabic_transcript)"\s*:\s*"((?:\\.|[^"\\])*)"/);
    const trVal = trMatch ? unescapeJsonField(trMatch[1]) : null;
    const srcVal = srcMatch ? unescapeJsonField(srcMatch[1]) : null;
    if ((trVal !== null && trVal.trim()) || (srcVal !== null && srcVal.trim())) {
      obj = {
        is_speech: true,
        source_transcript: srcVal || '',
        arabic_transcript: srcVal || '',
        translation: trVal || '',
        uncertain: true,
        uncertain_spans: [],
        _recoveredFromMalformed: true,
      };
    } else {
      const err = new Error('Could not parse structured JSON from Gemini Flash response.');
      err.code = 'MALFORMED_JSON';
      throw err;
    }
  }

  if (expectedSchema === 'mt') {
    const tr = typeof obj.translation === 'string' ? obj.translation.trim() : '';
    if (!tr) {
      const err = new Error('Gemini Flash MT JSON missing non-empty translation string.');
      err.code = 'MALFORMED_JSON';
      throw err;
    }
    return {
      translation: tr,
      uncertain: Boolean(obj.uncertain),
      notes: typeof obj.notes === 'string' ? obj.notes : '',
      _recoveredFromMalformed: Boolean(obj._recoveredFromMalformed),
    };
  }

  const sourceTranscript = typeof obj.source_transcript === 'string'
    ? obj.source_transcript
    : typeof obj.arabic_transcript === 'string'
      ? obj.arabic_transcript
      : '';
  const translation = typeof obj.translation === 'string' ? obj.translation : '';
  const isSpeech = typeof obj.is_speech === 'boolean' ? obj.is_speech : Boolean(sourceTranscript.trim());
  return {
    is_speech: isSpeech,
    detected_language: typeof obj.detected_language === 'string' ? obj.detected_language : '',
    source_transcript: sourceTranscript,
    arabic_transcript: sourceTranscript,
    translation,
    uncertain: Boolean(obj.uncertain),
    uncertain_spans: Array.isArray(obj.uncertain_spans)
      ? obj.uncertain_spans.filter((x) => typeof x === 'string')
      : [],
    _recoveredFromMalformed: Boolean(obj._recoveredFromMalformed),
  };
}

function retryAfterMs(res, fallbackMs) {
  const raw = res?.headers?.get?.('retry-after');
  if (!raw) return fallbackMs;
  const sec = Number.parseFloat(raw);
  if (Number.isFinite(sec) && sec > 0) {
    return Math.min(5000, Math.round(sec * 1000));
  }
  return fallbackMs;
}

export async function callGeminiFlashJson({
  apiKey,
  parts,
  systemInstruction,
  expectedSchema = 'asr_mt',
  fetchImpl = fetch,
  model = MODULAR_ASR_MT_MODEL,
}) {
  const url = `${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let jsonRetryCount = 0;

  while (true) {
    const activeParts = jsonRetryCount === 0
      ? parts
      : [
          ...parts,
          { text: 'Return ONE valid minified JSON object only with properly escaped quotes and no markdown.' },
        ];
    const body = {
      contents: [{ role: 'user', parts: activeParts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    let res;
    let text = '';
    let parsed = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
      text = await res.text();
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 3) break;
      await new Promise((r) => setTimeout(r, retryAfterMs(res, 1400 * attempt)));
    }

    if (!res.ok) {
      const msg = parsed?.error?.message || text || `Gemini Flash HTTP ${res.status}`;
      const err = new Error(msg);
      err.statusCode = res.status;
      err.code = res.status === 429
        ? 'RESOURCE_EXHAUSTED'
        : res.status === 503
          ? 'UPSTREAM_503'
          : 'MODULAR_ASR_MT_ERROR';
      throw err;
    }

    const candidateText = parsed?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    try {
      return parseAndValidateGeminiJson(candidateText, expectedSchema);
    } catch (parseErr) {
      const retryable = parseErr.code === 'MALFORMED_JSON' || parseErr.code === 'EMPTY_MODEL_RESPONSE';
      if (retryable && jsonRetryCount < 1) {
        jsonRetryCount += 1;
        continue;
      }
      const finalErr = new Error(parseErr.message || 'Malformed JSON returned by Gemini Flash.');
      finalErr.code = retryable ? 'MALFORMED_JSON_EXHAUSTED' : (parseErr.code || 'MALFORMED_JSON_EXHAUSTED');
      finalErr.statusCode = 502;
      throw finalErr;
    }
  }
}

export async function synthesizeGeminiStudioMaleWav({
  apiKey,
  text,
  targetLanguage = 'en',
  voiceName = 'Charon',
  fetchImpl = fetch,
  model = GEMINI_TTS_MODEL,
}) {
  const allowed = GEMINI_STUDIO_MALE_VOICES.some((v) => v.voiceName === voiceName);
  if (!allowed) {
    const err = new Error(`Unsupported or non-male Gemini TTS voice "${voiceName}".`);
    err.statusCode = 400;
    throw err;
  }
  const normalizedText = normalizeTextForSpeech(text, targetLanguage, { engine: 'gemini', maxChars: 900 });
  const url = `${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let res;
  let data = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: normalizedText }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    });
    data = await res.json().catch(() => null);
    if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 3) break;
    await new Promise((r) => setTimeout(r, 1400 * attempt));
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini TTS HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'GEMINI_TTS_ERROR';
    throw err;
  }
  const inline = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    throw new Error('Gemini TTS returned no audio data.');
  }
  return {
    wavBuffer: Buffer.from(inline.data, 'base64'),
    contentType: inline.mimeType || 'audio/wav',
    engine: `${model} (${voiceName})`,
    normalizedText,
  };
}

function buildSourceAsrSystemPrompt(sourceLanguage, targetLanguage) {
  const tgtLabel = targetLanguage === 'bn'
    ? 'natural, dignified Bangladeshi Bengali (বাংলা, SOV word order)'
    : 'clear, natural, dignified spoken English';
  const srcDesc = sourceLanguage === 'bn'
    ? 'Bangla (Bangladeshi Bengali, possibly mixed with English technical/Islamic terms)'
    : sourceLanguage === 'en'
      ? 'English (possibly containing technical terms, numbers, or Islamic terminology)'
      : sourceLanguage === 'auto'
        ? 'Arabic, Bangla, English, or mixed code-switched speech'
        : 'classical Arabic Islamic lecture speech (Duroos)';
  return [
    `You are a high-accuracy speech recognizer and faithful simultaneous translator for ${srcDesc}.`,
    `Transcribe ONLY what is clearly spoken into source_transcript (preserving the speaker's actual language and code-switched technical terms, proper nouns, numbers, dates, and punctuation).`,
    `Simultaneously translate source_transcript into ${tgtLabel} in the translation field — faithful, natural, zero commentary, zero invented citations or Hadith grades.`,
    'Context hints are ONLY for spelling consistency and resolving ambiguity; NEVER hallucinate words from context that are not audible in the audio.',
    'If the audio is silence, noise, or non-speech, set is_speech to false and leave source_transcript and translation empty.',
  ].join(' ');
}

const BN_NOMINAL_SUFFIXES = [
  'গুলোর', 'সমূহের', 'টির', 'টার', 'গুলো', 'গুলি', 'সমূহ', 'েরা', 'ের', 'এর', 'তে', 'কে', 'টি', 'টা', 'গণ', 'রা', 'র', 'ে', 'ও', 'ই',
];

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractTargetVariants(rawTarget, aliases = []) {
  const out = [];
  const raw = String(rawTarget || '').trim();
  if (raw) {
    const base = raw.split('—')[0].trim();
    const paren = base.match(/\(([^)]+)\)/);
    const core = base.split('(')[0].trim();
    if (core) out.push(core);
    if (paren?.[1]) {
      for (const p of paren[1].split(/[,/]/)) {
        if (p.trim()) out.push(p.trim());
      }
    }
  }
  for (const a of Array.isArray(aliases) ? aliases : []) {
    const clean = String(a || '').split('(')[0].split('—')[0].trim();
    if (clean) out.push(clean);
  }
  return [...new Set(out.map((s) => s.normalize('NFC').toLowerCase()).filter((s) => s.length >= 2 && s.length <= 36))];
}

export function matchesTargetTermMorphologically(candidate, lowOut, targetLanguage = 'en') {
  const cand = String(candidate || '').normalize('NFC').toLowerCase().trim();
  if (cand.length < 2 || cand.length > 36) return false;
  const hay = String(lowOut || '').normalize('NFC').toLowerCase();
  if (!hay) return false;

  if (targetLanguage === 'bn') {
    if (hay.includes(cand)) return true;
    if (cand.length < 3) return false;
    const stems = cand.endsWith('হ') && cand.length >= 4 ? [cand, cand.slice(0, -1)] : [cand];
    const tokens = hay.split(/[\s,.;:!?'"()\[\]{}।—–\-/]+/).filter(Boolean);
    for (const tok of tokens) {
      for (const st of stems) {
        if (tok === st) return true;
        if (tok.startsWith(st)) {
          const rest = tok.slice(st.length);
          if (BN_NOMINAL_SUFFIXES.includes(rest)) return true;
        }
      }
    }
    return false;
  }

  if (cand.length < 3) return hay.includes(cand);
  const re = new RegExp(`\\b${escapeRegExp(cand)}(?:s|es|'s|’s)?\\b`, 'i');
  return re.test(hay);
}

export function shouldTriggerRefinement({
  kbHits,
  translation,
  sourceTranscript = '',
  targetLanguage,
  safety,
  modelUncertain,
  forceTwoPass,
  sessionGlossary = [],
}) {
  if (forceTwoPass) return true;
  if (modelUncertain) return true;
  if (!String(translation || '').trim()) return true;
  if (safety.status === 'BLOCK_CRITICAL_ERROR' || (safety.warnings && safety.warnings.length > 0)) return true;
  const lowOut = String(translation || '').normalize('NFC').toLowerCase();
  const lowSrc = String(sourceTranscript || '').normalize('NFC').toLowerCase();

  for (const h of (kbHits || []).slice(0, 6)) {
    const isHighPriority =
      h.kind === 'term' ||
      h.kind === 'scholar' ||
      (h.kind === 'bn_en' && (['islamic', 'proper_noun', 'technical'].includes(h.domain) || Number(h.score || 0) >= 12));
    if (!isHighPriority) continue;

    const rawTarget = targetLanguage === 'bn' ? (h.bengali || '') : (h.english || '');
    const aliases = targetLanguage === 'bn' ? (h.aliasesBn || []) : (h.aliasesEn || []);
    const variants = extractTargetVariants(rawTarget, aliases);
    if (variants.length === 0) continue;

    const satisfied = variants.some((v) => matchesTargetTermMorphologically(v, lowOut, targetLanguage));
    if (!satisfied) {
      return true;
    }
  }

  if (lowSrc && Array.isArray(sessionGlossary)) {
    for (const lock of sessionGlossary) {
      const lockSrc = String(lock?.source || '').normalize('NFC').toLowerCase().trim();
      const lockTgt = String(lock?.target || '').normalize('NFC').toLowerCase().trim();
      if (lockSrc.length >= 2 && lockTgt.length >= 2 && lowSrc.includes(lockSrc)) {
        if (!matchesTargetTermMorphologically(lockTgt, lowOut, targetLanguage)) {
          return true;
        }
      }
    }
  }
  return false;
}

export async function runModularChunkTranslation({
  pcm16kBase64,
  sourceLanguage = 'ar',
  targetLanguage = 'en',
  voiceId = '',
  speed = 1.0,
  style = '',
  activeBookId = null,
  lectureTitle = '',
  rollingArabicContext = [],
  rollingSourceContext = [],
  rollingTargetContext = [],
  sessionGlossary = [],
  forceTwoPass = false,
  userGeminiApiKey = '',
  config,
  kbRetriever,
  ttsService,
  fetchImpl = fetch,
}) {
  const tStart = performance.now();
  const srcLang = isValidSourceLanguage(sourceLanguage) ? sourceLanguage : 'ar';
  const lang = targetLanguage === 'bn' ? 'bn' : 'en';
  const effectiveApiKey = (userGeminiApiKey || config.geminiApiKey || '').trim();

  if (!pcm16kBase64 || typeof pcm16kBase64 !== 'string') {
    const err = new Error('Missing pcm16kBase64 audio payload.');
    err.statusCode = 400;
    throw err;
  }

  const pcmBytes = Buffer.from(pcm16kBase64, 'base64');
  const validLen = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  if (validLen < 3200) {
    const err = new Error('Audio chunk too short (minimum 100 ms of 16 kHz PCM required).');
    err.statusCode = 400;
    throw err;
  }

  const alignedPcm = pcmBytes.subarray(0, validLen);
  const inputDurationSec = Number((validLen / (16000 * 2)).toFixed(2));
  const inputRms = Number(computePcm16Rms(alignedPcm).toFixed(4));

  const localAvailable = Boolean(ttsService?.isLocalWorkerAvailable?.());
  const defaultVoiceId = localAvailable
    ? (lang === 'bn' ? 'piper_bn_spk0' : 'kokoro_en_george')
    : 'gemini_charon';
  const chosenVoiceId = String(voiceId || defaultVoiceId).trim();
  const voiceSpec = findAllowedMaleVoiceSpec(chosenVoiceId, lang);
  if (!voiceSpec) {
    const err = new Error(
      `Unsupported or non-male voiceId "${chosenVoiceId}". Only verified male narrators are permitted.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (voiceSpec.kind === 'local' && voiceSpec.lang !== lang) {
    const err = new Error(
      `Voice "${voiceSpec.name}" is for ${voiceSpec.lang.toUpperCase()}, not ${lang.toUpperCase()}. Choose a matching male narrator.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (inputRms < SILENCE_RMS_THRESHOLD) {
    return {
      ok: true,
      skippedSilent: true,
      sourceLanguage: srcLang,
      detectedLanguage: 'none',
      refinementTriggered: false,
      reason: `Captured audio chunk is silent (RMS ${inputRms.toFixed(4)} < ${SILENCE_RMS_THRESHOLD}). Press Play and unmute the lecture.`,
      inputDurationSec,
      inputRms,
      arabic: '',
      sourceTranscript: '',
      translation: '',
      audioBytes: 0,
      audioBase64: '',
      sessionGlossary: Array.isArray(sessionGlossary) ? sessionGlossary : [],
      timings: { asrMs: 0, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - tStart) },
    };
  }

  const prevSrcArr = (Array.isArray(rollingSourceContext) && rollingSourceContext.length > 0
    ? rollingSourceContext
    : Array.isArray(rollingArabicContext) ? rollingArabicContext : []
  ).slice(-4).map((s) => String(s || '').trim()).filter(Boolean);
  const prevTargetArr = Array.isArray(rollingTargetContext)
    ? rollingTargetContext.slice(-3).map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const prevSource = prevSrcArr.join(' | ');
  const lastSource = prevSrcArr.length > 0 ? prevSrcArr[prevSrcArr.length - 1] : '';
  const prevTarget = prevTargetArr.join(' | ');
  const lastTarget = prevTargetArr.length > 0 ? prevTargetArr[prevTargetArr.length - 1] : '';

  // Pre-ASR Context Priming (lightweight hints from title, rolling context, and locked glossary)
  let preHintsText = '';
  let sourceBookInfo = { identified: false, book: null };
  if (kbRetriever) {
    if (activeBookId) {
      const found = kbRetriever.books.find((b) => b.id === activeBookId);
      if (found) sourceBookInfo = { identified: true, book: found };
    } else if (lectureTitle || prevSource) {
      sourceBookInfo = kbRetriever.identifySourceBook(`${lectureTitle} ${prevSource}`);
    }
    const seedText = `${lectureTitle} ${prevSource}`.trim();
    if (seedText || (Array.isArray(sessionGlossary) && sessionGlossary.length > 0)) {
      if (typeof kbRetriever.formatDirectionalContext === 'function') {
        preHintsText = kbRetriever.formatDirectionalContext(seedText, {
          sourceLanguage: srcLang,
          targetLanguage: lang,
          topK: 6,
          activeBookId: sourceBookInfo.book?.id || null,
          sessionGlossary,
        }).text;
      } else {
        preHintsText = kbRetriever.formatCompactContext(seedText, lang, 6, { activeBookId: sourceBookInfo.book?.id || null });
      }
    }
  }

  const wavBuffer = buildWavFromPcm16k(alignedPcm, 16000);
  const localModularUrl = (process.env.LOCAL_MODULAR_URL || '').trim();
  let asrMtBackend = `gemini-flash (${MODULAR_ASR_MT_MODEL})`;
  let sourceTranscript = '';
  let pass1Translation = '';
  let detectedLanguage = srcLang === 'auto' ? 'unknown' : srcLang;
  let uncertainSpans = [];
  let modelUncertain = false;
  let isSpeech = true;
  let asrMs = 0;

  // Stage 1: Contextual ASR (+ Joint Pass 1 Translation on Gemini Flash)
  const tAsr = performance.now();
  if (localModularUrl && isLoopbackUrl(localModularUrl)) {
    asrMtBackend = `local-modular (${localModularUrl})`;
    const r = await fetchImpl(`${localModularUrl.replace(/\/+$/, '')}/asr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wavBase64: wavBuffer.toString('base64'), sourceLanguage: srcLang }),
    });
    if (!r.ok) {
      throw new Error(`Local modular ASR server returned HTTP ${r.status}`);
    }
    const d = await r.json();
    sourceTranscript = String(d.source_transcript || d.arabic || '').trim();
    detectedLanguage = String(d.detected_language || detectedLanguage);
    isSpeech = d.is_speech !== false && Boolean(sourceTranscript);
    uncertainSpans = Array.isArray(d.uncertain_spans) ? d.uncertain_spans : [];
  } else {
    if (!effectiveApiKey) {
      const err = new Error('GEMINI_API_KEY is not configured in server .env.');
      err.statusCode = 503;
      err.code = 'API_KEY_MISSING';
      throw err;
    }
    const rules = buildModularTranslationRules(lang, { sourceLanguage: srcLang }).join('\n');
    const pass1Prompt = [
      `Source language hint: ${srcLang} | Target language: ${lang}.`,
      rules,
      prevSource ? `Previous source context (DO NOT repeat or hallucinate from this — use only for continuity): ${prevSource}` : '',
      prevTarget ? `Previous ${lang.toUpperCase()} context (consistency only — DO NOT repeat): ${prevTarget}` : '',
      sourceBookInfo.identified ? `Lecture Source Book: ${sourceBookInfo.book.english_title} (${sourceBookInfo.book.arabic_title}).` : '',
      preHintsText,
      'Return strict JSON: {"is_speech": boolean, "detected_language": "ar"|"bn"|"en"|"mixed", "source_transcript": string, "translation": string, "uncertain_spans": string[], "uncertain": boolean}',
    ].filter(Boolean).join('\n');

    const asrJson = await callGeminiFlashJson({
      apiKey: effectiveApiKey,
      expectedSchema: 'asr_mt',
      fetchImpl,
      systemInstruction: buildSourceAsrSystemPrompt(srcLang, lang),
      parts: [
        {
          inlineData: {
            mimeType: 'audio/wav',
            data: wavBuffer.toString('base64'),
          },
        },
        { text: pass1Prompt },
      ],
    });
    sourceTranscript = String(asrJson.source_transcript || asrJson.arabic_transcript || '').trim();
    pass1Translation = String(asrJson.translation || '').trim();
    detectedLanguage = String(asrJson.detected_language || detectedLanguage);
    modelUncertain = Boolean(asrJson.uncertain);
    isSpeech = Boolean(asrJson.is_speech) && Boolean(sourceTranscript);
    uncertainSpans = Array.isArray(asrJson.uncertain_spans) ? asrJson.uncertain_spans : [];
  }
  asrMs = Math.round(performance.now() - tAsr);

  if (!isSpeech || !sourceTranscript) {
    return {
      ok: true,
      skippedSilent: true,
      sourceLanguage: srcLang,
      detectedLanguage: 'none',
      refinementTriggered: false,
      reason: 'ASR detected no intelligible speech in this chunk.',
      engine: { asrMtBackend, ttsEngine: voiceSpec.engine, voiceId: voiceSpec.id, voiceLabel: voiceSpec.label, license: voiceSpec.license },
      inputDurationSec,
      inputRms,
      arabic: '',
      sourceTranscript: '',
      translation: '',
      audioBytes: 0,
      audioBase64: '',
      sessionGlossary: Array.isArray(sessionGlossary) ? sessionGlossary : [],
      timings: { asrMs, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - tStart) },
    };
  }

  // Deduplicate source chunk overlap (handles forced tail overlaps cleanly)
  const srcDedup = deduplicateBoundaryOverlap(lastSource, sourceTranscript);
  if (srcDedup.text) sourceTranscript = srcDedup.text;

  // Stage 2: Multilingual Terminology KB Retrieval (< 2 ms)
  const tKb = performance.now();
  let kbHits = [];
  let compactKbHints = '';
  if (kbRetriever) {
    if (!sourceBookInfo.identified && !activeBookId) {
      sourceBookInfo = kbRetriever.identifySourceBook(`${lectureTitle} ${sourceTranscript}`);
    }
    const useMulti = typeof kbRetriever.retrieveMultilingual === 'function' && srcLang !== 'ar';
    const rawHits = useMulti
      ? kbRetriever.retrieveMultilingual(sourceTranscript, {
          sourceLanguage: srcLang === 'auto' ? detectedLanguage : srcLang,
          targetLanguage: lang,
          topK: 8,
          activeBookId: sourceBookInfo.book?.id || null,
        })
      : kbRetriever.retrieve(sourceTranscript, 8, { activeBookId: sourceBookInfo.book?.id || null });

    kbHits = rawHits.map((h) => ({
      kind: h.kind,
      id: h.id,
      score: h.score,
      domain: h.entry.domain || h.kind,
      arabic: h.entry.arabic || h.entry.ar || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
      english: h.entry.english || h.entry.en || h.entry.english_title || '',
      bengali: h.entry.bengali || h.entry.bn || h.entry.bengali_title || '',
      aliasesEn: h.entry.aliases_en || h.entry.alternatives || [],
      aliasesBn: h.entry.aliases_bn || [],
      source: h.entry.source_reference || h.entry.verified_editions?.[0] || h.entry.known_for || (h.kind === 'bn_en' ? (srcLang === 'bn' ? h.entry.bn : h.entry.en) : ''),
    }));
    compactKbHints = typeof kbRetriever.formatDirectionalContext === 'function'
      ? kbRetriever.formatDirectionalContext(sourceTranscript, {
          sourceLanguage: srcLang === 'auto' ? detectedLanguage : srcLang,
          targetLanguage: lang,
          topK: 8,
          activeBookId: sourceBookInfo.book?.id || null,
          sessionGlossary,
        }).text
      : kbRetriever.formatCompactContext(sourceTranscript, lang, 8, { activeBookId: sourceBookInfo.book?.id || null });
  }
  const kbMs = Math.round(performance.now() - tKb);

  // Local safety check on Pass 1 translation
  let rawTranslation = pass1Translation;
  let safety = evaluateSegmentSafety({
    arabic: sourceTranscript,
    sourceText: sourceTranscript,
    sourceLanguage: srcLang === 'auto' ? detectedLanguage : srcLang,
    translation: deduplicateBoundaryOverlap(lastTarget, rawTranslation).text,
    targetLanguage: lang,
  });

  // Stage 2B: Adaptive Pass 2 KB-Refinement (runs ONLY when Pass 1 misses KB terms, flags uncertainty, or hits a safety check!)
  const tMt = performance.now();
  const refinementNeeded = shouldTriggerRefinement({
    kbHits,
    translation: rawTranslation,
    sourceTranscript,
    targetLanguage: lang,
    safety,
    modelUncertain,
    forceTwoPass: forceTwoPass || !rawTranslation,
    sessionGlossary,
  });

  if (refinementNeeded) {
    const targetName = lang === 'bn'
      ? 'natural, dignified Bangladeshi Bengali (বাংলা)'
      : 'clear, natural, dignified English';
    const srcLabel = srcLang === 'bn' ? 'Bangla' : srcLang === 'en' ? 'English' : srcLang === 'auto' ? detectedLanguage : 'classical Arabic';
    const mtPromptLines = [
      `Refine and faithfully translate this ${srcLabel} speech excerpt into ${targetName}.`,
      'Rules:',
      ...buildModularTranslationRules(lang, { sourceLanguage: srcLang }),
      prevSource ? `Previous source context (do not re-translate): ${prevSource}` : '',
      prevTarget ? `Previous ${lang.toUpperCase()} context (consistency only — do not repeat): ${prevTarget}` : '',
      sourceBookInfo.identified ? `Lecture Source Book: ${sourceBookInfo.book.english_title} (${sourceBookInfo.book.arabic_title}).` : '',
      compactKbHints || '',
      safety.flags?.length ? `Fix these detected issues from draft: ${safety.flags.map((f) => f.detail).join('; ')}` : '',
      `Source transcript:\n${sourceTranscript}`,
      rawTranslation ? `Draft translation (improve accuracy, naturalness, and terminology):\n${rawTranslation}` : '',
      'Return strict JSON: {"translation": string, "uncertain": boolean, "notes": string}',
    ].filter(Boolean);

    const mtJson = await callGeminiFlashJson({
      apiKey: effectiveApiKey,
      expectedSchema: 'mt',
      fetchImpl,
      systemInstruction:
        'You are an exact, natural-sounding multilingual translator specializing in Bangla, English, and classical Arabic Islamic lectures. Preserve meaning, numbers, names, and verified terminology with zero commentary or hallucinations.',
      parts: [{ text: mtPromptLines.join('\n') }],
    });
    rawTranslation = String(mtJson.translation || rawTranslation).trim();
    modelUncertain = Boolean(mtJson.uncertain);
  }
  const dedup = deduplicateBoundaryOverlap(lastTarget, rawTranslation);
  const translation = dedup.text;
  const mtMs = Math.round(performance.now() - tMt);

  // Stage 3: Final Bidirectional Safety Gate (blocks critical reversals BEFORE speech!)
  safety = evaluateSegmentSafety({
    arabic: sourceTranscript,
    sourceText: sourceTranscript,
    sourceLanguage: srcLang === 'auto' ? detectedLanguage : srcLang,
    translation,
    targetLanguage: lang,
  });

  const updatedGlossary = extractSessionTermLocks(sessionGlossary, kbHits, translation, lang, 16);
  const blocked = safety.status === 'BLOCK_CRITICAL_ERROR' || !translation;
  const holdMessage =
    lang === 'bn'
      ? 'সতর্কতা: এই অংশটি যাচাইয়ের জন্য স্থগিত রাখা হয়েছে।'
      : 'Notice: This segment was held for review by the theological safety gate.';

  // Stage 4: Verified Male-Only TTS (with text normalization for units/numbers/prosody)
  const tTts = performance.now();
  let audioBase64 = '';
  let audioBytes = 0;
  let ttsEngineUsed = voiceSpec.engine;
  let ttsTextNormalized = '';
  let spokenAudioBlocked = false;

  if (!blocked) {
    if (voiceSpec.kind === 'cloud') {
      const synth = await synthesizeGeminiStudioMaleWav({
        apiKey: effectiveApiKey,
        text: translation,
        targetLanguage: lang,
        voiceName: voiceSpec.voiceName,
        fetchImpl,
      });
      audioBase64 = synth.wavBuffer.toString('base64');
      audioBytes = synth.wavBuffer.byteLength;
      ttsEngineUsed = synth.engine;
      ttsTextNormalized = synth.normalizedText;
    } else {
      ttsTextNormalized = normalizeTextForSpeech(translation, lang, { engine: voiceSpec.engine, maxChars: 900 });
      const synth = await ttsService.synthesizePreview({
        voiceId: voiceSpec.id,
        text: ttsTextNormalized,
        speed,
        style,
      });
      audioBase64 = synth.wavBuffer.toString('base64');
      audioBytes = synth.wavBuffer.byteLength;
      ttsEngineUsed = synth.engine || voiceSpec.engine;
    }
  } else {
    spokenAudioBlocked = true;
  }
  const ttsMs = Math.round(performance.now() - tTts);

  return {
    ok: true,
    skippedSilent: false,
    blocked,
    spokenAudioBlocked,
    holdMessage: blocked ? holdMessage : null,
    sourceLanguage: srcLang,
    detectedLanguage,
    refinementTriggered: refinementNeeded,
    contentCategory: safety.contentCategory || 'translation',
    educationalDisclaimer:
      'AI-generated educational translation for study assistance only; verify rulings and primary texts with qualified scholars.',
    engine: {
      asrMtBackend,
      ttsEngine: ttsEngineUsed,
      voiceId: voiceSpec.id,
      voiceLabel: voiceSpec.label,
      voiceGender: 'male',
      license: voiceSpec.license,
    },
    inputDurationSec,
    inputRms,
    arabic: sourceTranscript, // Backward-compatible alias for v2.3 clients
    sourceTranscript,
    uncertainSpans,
    translation,
    ttsTextNormalized,
    deduplicated: {
      sourceOverlapRemoved: srcDedup.overlapWordsRemoved,
      overlapWordsRemoved: dedup.overlapWordsRemoved,
      matchedPhrase: dedup.matchedPhrase,
    },
    sessionGlossary: updatedGlossary,
    modelUncertainty: modelUncertain,
    sourceBook: sourceBookInfo.identified
      ? {
          identified: true,
          id: sourceBookInfo.book.id,
          domain: sourceBookInfo.book.domain,
          arabicTitle: sourceBookInfo.book.arabic_title,
          englishTitle: sourceBookInfo.book.english_title,
          bengaliTitle: sourceBookInfo.book.bengali_title,
          author: sourceBookInfo.book.author_arabic,
        }
      : { identified: false, book: null },
    kbHits,
    safety,
    audioBase64,
    audioMimeType: 'audio/wav',
    audioBytes,
    timings: {
      asrMs,
      kbMs,
      mtMs,
      ttsMs,
      totalMs: Math.round(performance.now() - tStart),
    },
  };
}
