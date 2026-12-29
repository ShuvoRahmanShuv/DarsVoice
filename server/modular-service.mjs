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
import { buildModularTranslationRules } from './prompts.mjs';
import { deduplicateBoundaryOverlap } from './text-continuity.mjs';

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

function parseJsonResponseText(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiFlashJson({ apiKey, parts, systemInstruction, fetchImpl = fetch, model = MODULAR_ASR_MT_MODEL }) {
  const url = `${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const msg = parsed?.error?.message || text || `Gemini Flash HTTP ${res.status}`;
    const err = new Error(msg);
    err.statusCode = res.status;
    err.code = res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'MODULAR_ASR_MT_ERROR';
    throw err;
  }

  const candidateText = parsed?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!candidateText.trim()) {
    throw new Error('Gemini Flash returned an empty response.');
  }
  return parseJsonResponseText(candidateText);
}

export async function synthesizeGeminiStudioMaleWav({
  apiKey,
  text,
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
  const url = `${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: String(text || '').slice(0, 900) }] }],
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
  const data = await res.json().catch(() => null);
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
  };
}

export async function runModularChunkTranslation({
  pcm16kBase64,
  targetLanguage = 'en',
  voiceId = '',
  speed = 1.0,
  style = '',
  activeBookId = null,
  lectureTitle = '',
  rollingArabicContext = [],
  rollingTargetContext = [],
  userGeminiApiKey = '',
  config,
  kbRetriever,
  ttsService,
  fetchImpl = fetch,
}) {
  const tStart = performance.now();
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
      reason: `Captured audio chunk is silent (RMS ${inputRms.toFixed(4)} < ${SILENCE_RMS_THRESHOLD}). Press Play and unmute the lecture.`,
      inputDurationSec,
      inputRms,
      arabic: '',
      translation: '',
      audioBytes: 0,
      audioBase64: '',
      timings: { asrMs: 0, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - tStart) },
    };
  }

  const wavBuffer = buildWavFromPcm16k(alignedPcm, 16000);
  const localModularUrl = (process.env.LOCAL_MODULAR_URL || '').trim();
  let asrMtBackend = `gemini-flash (${MODULAR_ASR_MT_MODEL})`;
  let arabicTranscript = '';
  let uncertainSpans = [];
  let isSpeech = true;
  let asrMs = 0;

  // Stage 1: Classical Arabic ASR
  const tAsr = performance.now();
  if (localModularUrl && isLoopbackUrl(localModularUrl)) {
    asrMtBackend = `local-modular (${localModularUrl})`;
    const r = await fetchImpl(`${localModularUrl.replace(/\/+$/, '')}/asr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wavBase64: wavBuffer.toString('base64') }),
    });
    if (!r.ok) {
      throw new Error(`Local modular ASR server returned HTTP ${r.status}`);
    }
    const d = await r.json();
    arabicTranscript = String(d.arabic || '').trim();
    isSpeech = d.is_speech !== false && Boolean(arabicTranscript);
    uncertainSpans = Array.isArray(d.uncertain_spans) ? d.uncertain_spans : [];
  } else {
    if (!effectiveApiKey) {
      const err = new Error('GEMINI_API_KEY is not configured in server .env.');
      err.statusCode = 503;
      err.code = 'API_KEY_MISSING';
      throw err;
    }
    const asrJson = await callGeminiFlashJson({
      apiKey: effectiveApiKey,
      fetchImpl,
      systemInstruction:
        'You are a high-accuracy classical Arabic ASR transcriber for Islamic lectures (Duroos). Transcribe ONLY what is clearly spoken. Never invent words, never translate, and never add punctuation commentary. If the audio is silence, noise, or non-speech, set is_speech to false and arabic_transcript to "".',
      parts: [
        {
          inlineData: {
            mimeType: 'audio/wav',
            data: wavBuffer.toString('base64'),
          },
        },
        {
          text: 'Return strict JSON: {"is_speech": boolean, "arabic_transcript": string, "uncertain_spans": string[]}',
        },
      ],
    });
    isSpeech = Boolean(asrJson.is_speech) && Boolean(String(asrJson.arabic_transcript || '').trim());
    arabicTranscript = String(asrJson.arabic_transcript || '').trim();
    uncertainSpans = Array.isArray(asrJson.uncertain_spans) ? asrJson.uncertain_spans : [];
  }
  asrMs = Math.round(performance.now() - tAsr);

  if (!isSpeech || !arabicTranscript) {
    return {
      ok: true,
      skippedSilent: true,
      reason: 'ASR detected no intelligible Arabic speech in this chunk.',
      engine: { asrMtBackend, ttsEngine: voiceSpec.engine, voiceId: voiceSpec.id, voiceLabel: voiceSpec.label, license: voiceSpec.license },
      inputDurationSec,
      inputRms,
      arabic: '',
      translation: '',
      audioBytes: 0,
      audioBase64: '',
      timings: { asrMs, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - tStart) },
    };
  }

  // Stage 2: Selective Islamic Knowledge Base Retrieval (Source-book priority!)
  const tKb = performance.now();
  let sourceBookInfo = { identified: false, book: null };
  let kbHits = [];
  let compactKbHints = '';
  if (kbRetriever) {
    if (activeBookId) {
      const found = kbRetriever.books.find((b) => b.id === activeBookId);
      if (found) sourceBookInfo = { identified: true, book: found };
    } else {
      sourceBookInfo = kbRetriever.identifySourceBook(`${lectureTitle} ${arabicTranscript}`);
    }
    const rawHits = kbRetriever.retrieve(arabicTranscript, 8, { activeBookId: sourceBookInfo.book?.id || null });
    kbHits = rawHits.map((h) => ({
      kind: h.kind,
      id: h.id,
      score: h.score,
      arabic: h.entry.arabic || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
      english: h.entry.english || h.entry.english_title || '',
      bengali: h.entry.bengali || h.entry.bengali_title || '',
      source: h.entry.source_reference || h.entry.verified_editions?.[0] || h.entry.known_for || '',
    }));
    compactKbHints = kbRetriever.formatCompactContext(arabicTranscript, lang, 8, {
      activeBookId: sourceBookInfo.book?.id || null,
    });
  }
  const kbMs = Math.round(performance.now() - tKb);

  // Stage 2B: Contextual KB-Grounded Translation (Pass 2 — Dual Rolling Context)
  const tMt = performance.now();
  const prevArabic = Array.isArray(rollingArabicContext)
    ? rollingArabicContext.slice(-4).map((s) => String(s || '').trim()).filter(Boolean).join(' | ')
    : '';
  const prevTargetArr = Array.isArray(rollingTargetContext)
    ? rollingTargetContext.slice(-3).map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const prevTarget = prevTargetArr.join(' | ');
  const lastTarget = prevTargetArr.length > 0 ? prevTargetArr[prevTargetArr.length - 1] : '';
  const targetName =
    lang === 'bn'
      ? 'natural, dignified, formal Bangladeshi Bengali (বাংলা)'
      : 'clear, dignified, formal English';

  const mtPromptLines = [
    `Translate the following classical Arabic Islamic lecture excerpt into ${targetName}.`,
    'Rules:',
    ...buildModularTranslationRules(lang),
    prevArabic ? `Previous Arabic context (for pronoun/sentence continuity ONLY — do not re-translate): ${prevArabic}` : '',
    prevTarget ? `Previous ${lang.toUpperCase()} translation context (maintain consistent terminology & tone ONLY — do not repeat): ${prevTarget}` : '',
    sourceBookInfo.identified
      ? `Lecture Source Book: ${sourceBookInfo.book.english_title} (${sourceBookInfo.book.arabic_title}).`
      : '',
    compactKbHints || '',
    `Current Arabic utterance to translate:\n${arabicTranscript}`,
    'Return strict JSON: {"translation": string, "uncertain": boolean, "notes": string}',
  ].filter(Boolean);

  const mtJson = await callGeminiFlashJson({
    apiKey: effectiveApiKey,
    fetchImpl,
    systemInstruction:
      'You are an exact, faithful Islamic Dars translator specializing in classical Arabic Aqeedah, Hadith, Tafsir, Fiqh, and grammar. Never invent missing text, Hadith grades, verse citations, or doctrinal commentary.',
    parts: [{ text: mtPromptLines.join('\n') }],
  });
  const rawTranslation = String(mtJson.translation || '').trim();
  const dedup = deduplicateBoundaryOverlap(lastTarget, rawTranslation);
  const translation = dedup.text;
  const mtMs = Math.round(performance.now() - tMt);

  // Stage 3: Theological Safety Gate (blocks critical reversals BEFORE speech!)
  const safety = evaluateSegmentSafety({
    arabic: arabicTranscript,
    translation,
    targetLanguage: lang,
  });

  const blocked = safety.status === 'BLOCK_CRITICAL_ERROR' || !translation;
  const holdMessage =
    lang === 'bn'
      ? 'সতর্কতা: এই অংশটি যাচাইয়ের জন্য স্থগিত রাখা হয়েছে।'
      : 'Notice: This segment was held for review by the theological safety gate.';

  // Stage 4: Verified Male-Only TTS (Gemini 3.8 Studio Male OR Local ONNX Male)
  const tTts = performance.now();
  let audioBase64 = '';
  let audioBytes = 0;
  let ttsEngineUsed = voiceSpec.engine;
  let spokenAudioBlocked = false;

  if (!blocked) {
    if (voiceSpec.kind === 'cloud') {
      const synth = await synthesizeGeminiStudioMaleWav({
        apiKey: effectiveApiKey,
        text: translation,
        voiceName: voiceSpec.voiceName,
        fetchImpl,
      });
      audioBase64 = synth.wavBuffer.toString('base64');
      audioBytes = synth.wavBuffer.byteLength;
      ttsEngineUsed = synth.engine;
    } else {
      const synth = await ttsService.synthesizePreview({
        voiceId: voiceSpec.id,
        text: translation,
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
    arabic: arabicTranscript,
    uncertainSpans,
    translation,
    deduplicated: {
      overlapWordsRemoved: dedup.overlapWordsRemoved,
      matchedPhrase: dedup.matchedPhrase,
    },
    modelUncertainty: Boolean(mtJson.uncertain),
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
