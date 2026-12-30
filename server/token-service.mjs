import { buildTranslationInstruction, isValidSourceLanguage, isValidTargetLanguage, isValidVoiceId } from './prompts.mjs';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
const WS_CONSTRAINED_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

/**
 * Pure request builder for POST /v1beta/auth_tokens with server-locked
 * bidiGenerateContentSetup for gemini-4-live-translate.
 */
export function buildEphemeralTokenPayload({
  model,
  sourceLanguage = 'ar',
  targetLanguage,
  voiceId = 'auto',
  echoTargetLanguage = false,
  ttlMinutes = 30,
  sourceBook = null,
  nowMs = Date.now(),
}) {
  if (!isValidSourceLanguage(sourceLanguage)) {
    throw new Error(`Unsupported source language: ${sourceLanguage}`);
  }
  if (!isValidTargetLanguage(targetLanguage)) {
    throw new Error(`Unsupported target language: ${targetLanguage}`);
  }
  if (!isValidVoiceId(voiceId)) {
    throw new Error(`Unsupported voice id: ${voiceId}`);
  }

  const normalizedModel = model.startsWith('models/') ? model : `models/${model}`;
  const expireTime = new Date(nowMs + ttlMinutes * 60_000).toISOString();
  const newSessionExpireTime = new Date(nowMs + 60_000).toISOString();

  const generationConfig = {
    responseModalities: ['AUDIO'],
    translationConfig: {
      targetLanguageCode: targetLanguage,
      echoTargetLanguage: Boolean(echoTargetLanguage),
    },
  };

  // Per official Gemini 4 Live Translate docs:
  // - Omit speechConfig for default instant speaker voice replication.
  // - When setting a fixed preset voice, place speechConfig as a sibling of translationConfig inside generationConfig.
  if (voiceId !== 'auto') {
    generationConfig.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: voiceId,
        },
      },
    };
  }

  const instructionText = buildTranslationInstruction(targetLanguage, { sourceLanguage, sourceBook });

  return {
    uses: 1,
    expireTime,
    newSessionExpireTime,
    bidiGenerateContentSetup: {
      model: normalizedModel,
      systemInstruction: {
        parts: [{ text: instructionText }],
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      generationConfig,
    },
  };
}

/**
 * Mints a single-use, short-lived ephemeral token using the server-side GEMINI_API_KEY.
 * The permanent API key never leaves this function or enters browser code.
 */
export async function mintEphemeralTranslateToken({
  apiKey,
  model,
  sourceLanguage = 'ar',
  targetLanguage,
  voiceId = 'auto',
  ttlMinutes = 30,
  sourceBook = null,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add your free-tier key from Google AI Studio to .env.'
    );
    err.statusCode = 503;
    err.code = 'API_KEY_MISSING';
    throw err;
  }

  const payload = buildEphemeralTokenPayload({
    model,
    sourceLanguage,
    targetLanguage,
    voiceId,
    ttlMinutes,
    sourceBook,
  });

  const url = `${GEMINI_API_BASE}/v1beta/auth_tokens`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(payload),
  });

  const rawText = await response.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const apiMessage =
      parsed?.error?.message ||
      rawText ||
      `Gemini auth_tokens endpoint returned HTTP ${response.status}`;
    const err = new Error(apiMessage);
    err.statusCode = response.status;
    err.code =
      response.status === 429
        ? 'RESOURCE_EXHAUSTED'
        : response.status === 401 || response.status === 403
          ? 'API_KEY_INVALID'
          : 'UPSTREAM_TOKEN_ERROR';
    throw err;
  }

  const tokenName = parsed?.name;
  if (!tokenName || typeof tokenName !== 'string') {
    const err = new Error('Gemini auth_tokens response did not include a valid ephemeral token.');
    err.statusCode = 502;
    err.code = 'INVALID_TOKEN_RESPONSE';
    throw err;
  }

  return {
    token: tokenName,
    wsUrl: `${WS_CONSTRAINED_BASE}?access_token=${encodeURIComponent(tokenName)}`,
    model: payload.bidiGenerateContentSetup.model,
    targetLanguage,
    voiceId,
    expireTime: payload.expireTime,
    newSessionExpireTime: payload.newSessionExpireTime,
  };
}
