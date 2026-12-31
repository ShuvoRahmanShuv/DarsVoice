/**
 * DarsVoice v2.6 — Shared Pure Learning Experience Validation & SRT Core.
 *
 * Pure ESM with ZERO Node-only imports so `server/` and Cloudflare Worker
 * (`worker/src/index.mjs`) enforce identical limits, ownership contracts,
 * timing integrity gates, and UTF-8 SRT formatting rules.
 */

export const GUEST_TRANSCRIPT_LIMIT = 25;
export const GOOGLE_TRANSCRIPT_LIMIT = 200;
export const GUEST_BOOKMARK_LIMIT = 100;
export const GOOGLE_BOOKMARK_LIMIT = 500;
export const GUEST_TRANSCRIPT_RETENTION_DAYS = 30;
export const GUEST_TRANSCRIPT_RETENTION_MS = GUEST_TRANSCRIPT_RETENTION_DAYS * 24 * 3600 * 1000;

export const MAX_TRANSCRIPT_BODY_BYTES = 512 * 1024;
export const MAX_TRANSCRIPT_TEXT_CHARS = 120_000;
export const MAX_SEGMENT_TEXT_CHARS = 4_000;
export const MAX_SEGMENTS_PER_TRANSCRIPT = 1500;
export const MAX_TIMESTAMP_MS = 12 * 3600 * 1000; // 12 hours

export const VALID_BOOKMARK_KINDS = new Set(['transcript', 'segment', 'timestamp', 'passage']);
const VALID_SOURCE_LANGS = new Set(['ar', 'bn', 'en', 'auto']);
const VALID_TARGET_LANGS = new Set(['en', 'bn']);
const VALID_MODES = new Set(['direct-live', 'modular-studio']);
const ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidLearningId(value) {
  return typeof value === 'string' && ID_RE.test(value);
}

export function escapeLikePattern(raw) {
  return String(raw || '').replace(/[\\%_]/g, '\\$&');
}

function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

function cleanUrl(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 240);
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString().slice(0, 240);
  } catch {
    return null;
  }
}

export function transcriptLimitForRole(role) {
  return role === 'google' ? GOOGLE_TRANSCRIPT_LIMIT : GUEST_TRANSCRIPT_LIMIT;
}

export function bookmarkLimitForRole(role) {
  return role === 'google' ? GOOGLE_BOOKMARK_LIMIT : GUEST_BOOKMARK_LIMIT;
}

export function validateTranscriptInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid transcript payload.' };
  }

  const title = cleanText(body.title, 140);
  if (!title) {
    return { ok: false, error: 'Transcript title is required (1-140 characters).' };
  }

  const sourceLanguage = VALID_SOURCE_LANGS.has(body.sourceLanguage) ? body.sourceLanguage : 'ar';
  const targetLanguage = VALID_TARGET_LANGS.has(body.targetLanguage) ? body.targetLanguage : 'en';
  const translationMode = VALID_MODES.has(body.translationMode) ? body.translationMode : 'modular-studio';

  let videoId = null;
  if (body.videoId !== undefined && body.videoId !== null && body.videoId !== '') {
    if (typeof body.videoId !== 'string' || !YT_VIDEO_ID_RE.test(body.videoId)) {
      return { ok: false, error: 'Invalid YouTube videoId (expected 11 characters).' };
    }
    videoId = body.videoId;
  }

  const sourceUrl = cleanUrl(body.sourceUrl);

  let workSessionId = null;
  if (body.workSessionId !== undefined && body.workSessionId !== null && body.workSessionId !== '') {
    if (!isValidLearningId(body.workSessionId)) {
      return { ok: false, error: 'Invalid workSessionId format.' };
    }
    workSessionId = body.workSessionId;
  }

  const rawSegments = body.segments;
  const segments = [];
  if (rawSegments !== undefined && rawSegments !== null) {
    if (!Array.isArray(rawSegments)) {
      return { ok: false, error: 'segments must be an array.' };
    }
    if (rawSegments.length > MAX_SEGMENTS_PER_TRANSCRIPT) {
      return { ok: false, error: `Too many segments (max ${MAX_SEGMENTS_PER_TRANSCRIPT}).` };
    }

    let prevStartMs = -1;
    for (let i = 0; i < rawSegments.length; i += 1) {
      const seg = rawSegments[i];
      if (!seg || typeof seg !== 'object' || Array.isArray(seg)) {
        return { ok: false, error: `Segment ${i + 1} must be an object.` };
      }
      const sourceText = cleanText(seg.sourceText ?? seg.source_text ?? '', MAX_SEGMENT_TEXT_CHARS);
      const translatedText = cleanText(seg.translatedText ?? seg.translated_text ?? '', MAX_SEGMENT_TEXT_CHARS);
      if (!sourceText && !translatedText) {
        return { ok: false, error: `Segment ${i + 1} cannot be empty.` };
      }

      const rawTimingVerified = Boolean(seg.timingVerified === true || seg.timing_verified === 1 || seg.timing_verified === true);
      let startMs = null;
      let endMs = null;
      let timingVerified = false;
      if (rawTimingVerified) {
        const sVal = seg.startMs ?? seg.start_ms;
        const eVal = seg.endMs ?? seg.end_ms;
        if (!Number.isInteger(sVal) || !Number.isInteger(eVal)) {
          return { ok: false, error: `Segment ${i + 1} marked timingVerified requires integer startMs and endMs.` };
        }
        if (sVal < 0 || eVal <= sVal || eVal > MAX_TIMESTAMP_MS) {
          return { ok: false, error: `Segment ${i + 1} has out-of-range timing (${sVal}..${eVal} ms).` };
        }
        if (prevStartMs >= 0 && sVal < prevStartMs) {
          return { ok: false, error: `Segment ${i + 1} startMs (${sVal}) precedes previous segment (${prevStartMs}).` };
        }
        prevStartMs = sVal;
        startMs = sVal;
        endMs = eVal;
        timingVerified = true;
      }

      segments.push({
        seq: i,
        startMs,
        endMs,
        sourceText,
        translatedText,
        timingVerified,
      });
    }
  }

  let sourceTranscript = cleanText(body.sourceTranscript ?? '', MAX_TRANSCRIPT_TEXT_CHARS);
  let translatedTranscript = cleanText(body.translatedTranscript ?? '', MAX_TRANSCRIPT_TEXT_CHARS);

  if (!sourceTranscript && segments.length > 0) {
    sourceTranscript = segments.map((s) => s.sourceText).filter(Boolean).join('\n').slice(0, MAX_TRANSCRIPT_TEXT_CHARS);
  }
  if (!translatedTranscript && segments.length > 0) {
    translatedTranscript = segments.map((s) => s.translatedText).filter(Boolean).join('\n').slice(0, MAX_TRANSCRIPT_TEXT_CHARS);
  }

  if (!sourceTranscript && !translatedTranscript) {
    return { ok: false, error: 'At least one of sourceTranscript, translatedTranscript, or segments is required.' };
  }

  const timingVerified = segments.length > 0 && segments.every((s) => s.timingVerified);
  const durationMs = timingVerified
    ? segments.reduce((mx, s) => (s.endMs > mx ? s.endMs : mx), 0)
    : 0;

  return {
    ok: true,
    value: {
      title,
      videoId,
      sourceUrl,
      workSessionId,
      sourceLanguage,
      targetLanguage,
      translationMode,
      sourceTranscript,
      translatedTranscript,
      segments,
      segmentCount: segments.length,
      timingVerified,
      durationMs,
    },
  };
}

export function validateBookmarkInput(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid bookmark payload.' };
  }

  if (partial) {
    const out = {};
    if (body.title !== undefined) {
      const title = cleanText(body.title, 140);
      if (!title) return { ok: false, error: 'Bookmark title cannot be empty.' };
      out.title = title;
    }
    if (body.excerptText !== undefined) {
      out.excerptText = body.excerptText === null ? null : cleanText(body.excerptText, 800) || null;
    }
    if (body.timestampMs !== undefined) {
      if (body.timestampMs === null) {
        out.timestampMs = null;
      } else if (!Number.isInteger(body.timestampMs) || body.timestampMs < 0 || body.timestampMs > MAX_TIMESTAMP_MS) {
        return { ok: false, error: 'Invalid timestampMs value.' };
      } else {
        out.timestampMs = body.timestampMs;
      }
    }
    if (Object.keys(out).length === 0) {
      return { ok: false, error: 'No updatable bookmark fields provided.' };
    }
    return { ok: true, value: out };
  }

  const transcriptId = body.transcriptId;
  if (!isValidLearningId(transcriptId)) {
    return { ok: false, error: 'Valid transcriptId is required.' };
  }

  const bookmarkKind = body.bookmarkKind;
  if (!VALID_BOOKMARK_KINDS.has(bookmarkKind)) {
    return { ok: false, error: 'bookmarkKind must be one of: transcript, segment, timestamp, passage.' };
  }

  const title = cleanText(body.title, 140);
  if (!title) {
    return { ok: false, error: 'Bookmark title is required (1-140 characters).' };
  }

  let segmentId = null;
  if (body.segmentId !== undefined && body.segmentId !== null && body.segmentId !== '') {
    if (!isValidLearningId(body.segmentId)) {
      return { ok: false, error: 'Invalid segmentId format.' };
    }
    segmentId = body.segmentId;
  }

  let workSessionId = null;
  if (body.workSessionId !== undefined && body.workSessionId !== null && body.workSessionId !== '') {
    if (!isValidLearningId(body.workSessionId)) {
      return { ok: false, error: 'Invalid workSessionId format.' };
    }
    workSessionId = body.workSessionId;
  }

  const excerptText = body.excerptText !== undefined && body.excerptText !== null
    ? cleanText(body.excerptText, 800) || null
    : null;

  let timestampMs = null;
  if (body.timestampMs !== undefined && body.timestampMs !== null && body.timestampMs !== '') {
    if (!Number.isInteger(body.timestampMs) || body.timestampMs < 0 || body.timestampMs > MAX_TIMESTAMP_MS) {
      return { ok: false, error: 'Invalid timestampMs (expected integer ms between 0 and 12h).' };
    }
    timestampMs = body.timestampMs;
  }

  if (bookmarkKind === 'timestamp' && timestampMs === null) {
    return { ok: false, error: 'Timestamp bookmarks require a non-negative integer timestampMs.' };
  }
  if (bookmarkKind === 'passage' && !excerptText) {
    return { ok: false, error: 'Passage bookmarks require non-empty excerptText.' };
  }

  return {
    ok: true,
    value: {
      transcriptId,
      segmentId,
      workSessionId,
      bookmarkKind,
      title,
      excerptText,
      timestampMs,
    },
  };
}

export function parseHistoryQuery(searchParams) {
  const q = cleanText(searchParams.get('q') || '', 120);
  const rawSrc = searchParams.get('sourceLang') || 'all';
  const rawTgt = searchParams.get('targetLang') || 'all';
  const rawSort = searchParams.get('sort') || 'newest';
  const rawLimit = Number.parseInt(searchParams.get('limit') || '20', 10);
  const rawOffset = Number.parseInt(searchParams.get('offset') || '0', 10);

  return {
    q,
    sourceLang: VALID_SOURCE_LANGS.has(rawSrc) ? rawSrc : 'all',
    targetLang: VALID_TARGET_LANGS.has(rawTgt) ? rawTgt : 'all',
    sort: rawSort === 'oldest' ? 'oldest' : 'newest',
    limit: Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, rawLimit)) : 20,
    offset: Number.isFinite(rawOffset) ? Math.max(0, Math.min(10_000, rawOffset)) : 0,
  };
}

export function parseBookmarkQuery(searchParams) {
  const q = cleanText(searchParams.get('q') || '', 120);
  const rawTid = searchParams.get('transcriptId') || '';
  const rawLimit = Number.parseInt(searchParams.get('limit') || '50', 10);
  const rawOffset = Number.parseInt(searchParams.get('offset') || '0', 10);

  return {
    q,
    transcriptId: isValidLearningId(rawTid) ? rawTid : '',
    limit: Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50,
    offset: Number.isFinite(rawOffset) ? Math.max(0, Math.min(10_000, rawOffset)) : 0,
  };
}

export function formatTranscriptSummary(row) {
  if (!row) return null;
  const srcPreview = String(row.source_transcript || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const tgtPreview = String(row.translated_transcript || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return {
    id: row.id,
    workSessionId: row.work_session_id || null,
    title: row.title,
    videoId: row.video_id || null,
    sourceUrl: row.source_url || null,
    sourceLanguage: row.source_language,
    targetLanguage: row.target_language,
    translationMode: row.translation_mode,
    sourcePreview: srcPreview,
    translatedPreview: tgtPreview,
    segmentCount: Number(row.segment_count || 0),
    timingVerified: Boolean(Number(row.timing_verified) === 1),
    durationMs: Number(row.duration_ms || 0),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    expiresAtMs: row.expires_at_ms !== null && row.expires_at_ms !== undefined ? Number(row.expires_at_ms) : null,
  };
}

export function formatTranscriptDetailRecord(row) {
  if (!row) return null;
  return {
    ...formatTranscriptSummary(row),
    sourceTranscript: String(row.source_transcript || ''),
    translatedTranscript: String(row.translated_transcript || ''),
  };
}

export function formatTranscriptSegment(row) {
  if (!row) return null;
  return {
    id: row.id,
    transcriptId: row.transcript_id,
    seq: Number(row.seq),
    startMs: row.start_ms !== null && row.start_ms !== undefined ? Number(row.start_ms) : null,
    endMs: row.end_ms !== null && row.end_ms !== undefined ? Number(row.end_ms) : null,
    sourceText: String(row.source_text || ''),
    translatedText: String(row.translated_text || ''),
    timingVerified: Boolean(Number(row.timing_verified) === 1),
  };
}

export function formatBookmark(row) {
  if (!row) return null;
  return {
    id: row.id,
    transcriptId: row.transcript_id,
    transcriptTitle: row.transcript_title || null,
    segmentId: row.segment_id || null,
    workSessionId: row.work_session_id || null,
    bookmarkKind: row.bookmark_kind,
    title: row.title,
    excerptText: row.excerpt_text || null,
    timestampMs: row.timestamp_ms !== null && row.timestamp_ms !== undefined ? Number(row.timestamp_ms) : null,
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

// ===== Pure Honest SRT Export =====

export function formatSrtTimestamp(ms) {
  const clamped = Math.max(0, Math.round(Number(ms) || 0));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return (
    `${String(hours).padStart(2, '0')}:` +
    `${String(minutes).padStart(2, '0')}:` +
    `${String(seconds).padStart(2, '0')},` +
    `${String(millis).padStart(3, '0')}`
  );
}

/**
 * Splits a cue into balanced UTF-8 lines on word boundaries without ever
 * splitting grapheme clusters or Bengali/Arabic combining marks (`\p{M}`).
 */
export function wrapSrtText(rawText, maxLineChars = 46) {
  const normalized = String(rawText || '')
    .replace(/\r\n?/g, ' ')
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';

  const visualLen = (str) => str.replace(/\p{M}/gu, '').length;
  if (visualLen(normalized) <= maxLineChars) return normalized;

  const words = normalized.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    const candidate = `${current} ${word}`;
    if (visualLen(candidate) <= maxLineChars) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  return lines.join('\r\n');
}

export function buildSafeSrtFilename(title, lang, createdAtMs = Date.now()) {
  const datePart = new Date(Number(createdAtMs) || Date.now()).toISOString().slice(0, 10);
  const cleanLang = ['en', 'bn', 'ar', 'source'].includes(lang) ? lang : 'en';
  const stripped = String(title || 'darsvoice-transcript')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/\.\.+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'darsvoice-transcript';

  const asciiBase = stripped
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'darsvoice-lecture';

  const asciiFilename = `${asciiBase}-${datePart}-${cleanLang}.srt`;
  const utf8Filename = `${stripped}-${datePart}-${cleanLang}.srt`;
  const encodedUtf8 = encodeURIComponent(utf8Filename)
    .replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const contentDisposition = `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedUtf8}`;
  return { asciiFilename, utf8Filename, contentDisposition };
}

/**
 * Generates pure UTF-8 SRT ONLY from verified measured segment timings.
 * Never fabricates timestamps for untimed text.
 */
export function generateSrtFromTranscript({ transcript, segments, lang = 'target' }) {
  if (!transcript) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Transcript not found.' };
  }

  let trackField = null;
  let resolvedLang = lang;
  if (lang === 'source') {
    trackField = 'sourceText';
    resolvedLang = transcript.sourceLanguage || 'ar';
  } else if (lang === 'target' || lang === transcript.targetLanguage) {
    trackField = 'translatedText';
    resolvedLang = transcript.targetLanguage;
  } else if (lang === transcript.sourceLanguage) {
    trackField = 'sourceText';
    resolvedLang = transcript.sourceLanguage;
  } else {
    return {
      ok: false,
      status: 400,
      code: 'LANGUAGE_UNAVAILABLE',
      error: `Track "${lang}" is unavailable for this transcript (available: ${transcript.sourceLanguage}, ${transcript.targetLanguage}).`,
    };
  }

  const validTimed = Array.isArray(segments)
    ? segments.filter(
        (s) =>
          s &&
          s.timingVerified === true &&
          Number.isInteger(s.startMs) &&
          Number.isInteger(s.endMs) &&
          s.startMs >= 0 &&
          s.endMs > s.startMs
      )
    : [];

  if (!transcript.timingVerified || validTimed.length === 0) {
    return {
      ok: false,
      status: 422,
      code: 'TIMING_DATA_UNAVAILABLE',
      error:
        'Accurate subtitle timestamps are unavailable for this transcript. SRT export requires verified audio segment timings (captured in Studio Male TTS / Mode B).',
    };
  }

  validTimed.sort((a, b) => (a.startMs - b.startMs) || (a.seq - b.seq));

  const cues = [];
  for (const seg of validTimed) {
    const rawCueText = String(seg[trackField] || '').trim();
    if (!rawCueText) continue;

    let startMs = seg.startMs;
    const endMs = seg.endMs;
    if (cues.length > 0) {
      const prev = cues[cues.length - 1];
      if (startMs < prev.endMs) {
        startMs = prev.endMs;
      }
      if (endMs <= startMs) {
        // Merge zero-length overlap remainder into previous cue instead of inventing duration
        prev.text = `${prev.text} ${rawCueText}`.trim();
        continue;
      }
    }

    cues.push({ startMs, endMs, text: rawCueText });
  }

  if (cues.length === 0) {
    return {
      ok: false,
      status: 422,
      code: 'EMPTY_SRT_TRACK',
      error: `No timed text segments exist for the requested "${resolvedLang}" track.`,
    };
  }

  const maxLineChars = resolvedLang === 'bn' ? 42 : 46;
  const blocks = cues.map((cue, idx) => {
    const wrapped = wrapSrtText(cue.text, maxLineChars);
    return `${idx + 1}\r\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\r\n${wrapped}`;
  });
  const srt = `${blocks.join('\r\n\r\n')}\r\n`;
  const filenameMeta = buildSafeSrtFilename(transcript.title, resolvedLang, transcript.createdAtMs);

  return {
    ok: true,
    srt,
    cueCount: cues.length,
    lang: resolvedLang,
    ...filenameMeta,
  };
}
