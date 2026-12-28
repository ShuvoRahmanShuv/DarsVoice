/**
 * Pure YouTube URL parser & Official Haramain lecture channel presets.
 *
 * Strictly validates official YouTube video URLs across all 6 supported formats:
 *   1. youtube.com/watch?v=VIDEO_ID
 *   2. youtu.be/VIDEO_ID
 *   3. youtube.com/live/VIDEO_ID
 *   4. youtube.com/embed/VIDEO_ID
 *   5. youtube.com/shorts/VIDEO_ID
 *   6. m.youtube.com mobile equivalents
 *
 * Never converts arbitrary text or channel handles into video IDs.
 * Never falls back to a placeholder or unrelated video.
 */

export const HARAMAIN_CHANNELS = Object.freeze([
  {
    id: 'haram',
    name: 'Al-Masjid al-Haram',
    arabicName: 'المسجد الحرام',
    handle: '@twjehdm',
    url: 'https://www.youtube.com/@twjehdm',
    streamsUrl: 'https://www.youtube.com/@twjehdm/streams',
    liveUrl: 'https://www.youtube.com/@twjehdm/live',
  },
  {
    id: 'nabawi',
    name: 'Al-Masjid an-Nabawi',
    arabicName: 'المسجد النبوي',
    handle: '@wmngovksa',
    url: 'https://www.youtube.com/@wmngovksa',
    streamsUrl: 'https://www.youtube.com/@wmngovksa/streams',
    liveUrl: 'https://www.youtube.com/@wmngovksa/live',
  },
]);

export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidYouTubeVideoId(id) {
  return typeof id === 'string' && VIDEO_ID_RE.test(id);
}

/**
 * Maps official YouTube IFrame Player API error codes to clear, actionable messages.
 */
export function describeYouTubeError(code, canonicalUrl = '') {
  const numeric = Number(code);
  switch (numeric) {
    case 2:
      return {
        code: 2,
        title: 'Invalid YouTube Video ID',
        message: 'YouTube rejected the video ID parameter. Double-check that the lecture URL is complete and valid.',
        allowTabFallback: false,
      };
    case 5:
      return {
        code: 5,
        title: 'HTML5 Playback / Network Error',
        message: 'The YouTube HTML5 player could not play this stream inside the embed. Try opening the lecture directly on YouTube or check your internet connection.',
        allowTabFallback: true,
        canonicalUrl,
      };
    case 100:
      return {
        code: 100,
        title: 'Video Unavailable or Private',
        message: 'This video was removed, marked private, or the live stream has not started yet.',
        allowTabFallback: false,
      };
    case 101:
    case 150:
      return {
        code: numeric,
        title: 'Embedding Disabled by Channel Owner',
        message: 'The channel owner disabled third-party embedding for this video. Open it directly on YouTube and use the DarsVoice Browser Extension ("Translate This YouTube Tab") or Any Open YouTube Tab mode.',
        allowTabFallback: true,
        canonicalUrl,
      };
    case 153:
      return {
        code: 153,
        title: 'Embed Playback Restricted',
        message: 'YouTube blocked embedded playback for this video or browser context (Error 153). Open the lecture directly on YouTube and translate it via the DarsVoice Chrome/Edge Extension.',
        allowTabFallback: true,
        canonicalUrl,
      };
    default:
      return {
        code: numeric || 0,
        title: `YouTube Player Error (${numeric || 'Unknown'})`,
        message: 'Playback could not start inside the embedded player. You can open the lecture on YouTube directly and translate that tab.',
        allowTabFallback: true,
        canonicalUrl,
      };
  }
}

/**
 * Parses a YouTube URL cleanly without ever fabricating video IDs from arbitrary text.
 * Returns:
 *   { ok: true, kind: 'video', videoId, canonicalUrl, embedUrl }
 *   { ok: false, kind: 'channel', channelUrl, streamsUrl, handle, error }
 *   { ok: false, kind: 'invalid', error }
 */
export function parseYouTubeInput(rawInput, origin = '') {
  const input = String(rawInput ?? '').trim();
  if (!input) {
    return {
      ok: false,
      kind: 'invalid',
      error: 'Paste a full YouTube lecture or live stream URL (e.g. https://www.youtube.com/watch?v=...).',
    };
  }

  // Never convert bare words, channel handles, or arbitrary 11-character text into video IDs.
  if (input.startsWith('@')) {
    const cleanHandle = input.split(/[/?#\s]/)[0];
    if (cleanHandle.length >= 2) {
      return {
        ok: false,
        kind: 'channel',
        handle: cleanHandle,
        channelUrl: `https://www.youtube.com/${cleanHandle}`,
        streamsUrl: `https://www.youtube.com/${cleanHandle}/streams`,
        error:
          'Channel handle detected (not a specific lecture video). Open the official channel or Live Streams page on YouTube, pick a lecture, and paste its video URL or use the Chrome/Edge extension.',
      };
    }
  }

  // Must resemble a YouTube domain URL
  if (!/^(https?:\/\/)?(www\.|m\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(input)) {
    return {
      ok: false,
      kind: 'invalid',
      error:
        'Enter a valid official YouTube URL (youtube.com/watch?v=..., youtu.be/..., youtube.com/live/..., /embed/..., or /shorts/...). Arbitrary text is not accepted as a video ID.',
    };
  }

  let normalized = input;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let url;
  try {
    url = new URL(normalized);
  } catch {
    return { ok: false, kind: 'invalid', error: 'That does not look like a valid YouTube URL.' };
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const allowedHosts = new Set(['youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com']);
  if (!allowedHosts.has(host)) {
    return {
      ok: false,
      kind: 'invalid',
      error: 'Only official YouTube URLs (youtube.com, m.youtube.com, or youtu.be) are supported.',
    };
  }

  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = segments[0] || '';
    if (isValidYouTubeVideoId(id)) return buildVideoResult(id, origin);
    return { ok: false, kind: 'invalid', error: 'Missing valid 11-character YouTube video ID in youtu.be link.' };
  }

  if (segments[0] === 'watch') {
    const id = url.searchParams.get('v') || '';
    if (isValidYouTubeVideoId(id)) return buildVideoResult(id, origin);
    return { ok: false, kind: 'invalid', error: 'Missing valid "v=" video ID in YouTube watch URL.' };
  }

  if (['live', 'embed', 'shorts', 'v'].includes(segments[0])) {
    const id = segments[1] || '';
    if (isValidYouTubeVideoId(id)) return buildVideoResult(id, origin);
    return {
      ok: false,
      kind: 'invalid',
      error: `Missing valid 11-character video ID in /${segments[0]}/ link.`,
    };
  }

  if (segments[0]?.startsWith('@') || segments[0] === 'channel' || segments[0] === 'c') {
    const baseSegment = segments[0].startsWith('@') ? segments[0] : `${segments[0]}/${segments[1] || ''}`;
    const channelUrl = `https://www.youtube.com/${baseSegment.replace(/\/+$/, '')}`;
    return {
      ok: false,
      kind: 'channel',
      handle: segments[0].startsWith('@') ? segments[0] : baseSegment,
      channelUrl,
      streamsUrl: `${channelUrl}/streams`,
      error:
        'Channel URL detected — channels do not have a single fixed video ID. Open the Official Channel or Live Streams page, choose a lecture, and paste its video URL or click "Translate This YouTube Tab" in the extension.',
    };
  }

  return {
    ok: false,
    kind: 'invalid',
    error: 'Could not extract a valid YouTube video ID. Paste a /watch?v=..., /live/..., /embed/..., /shorts/..., or youtu.be/... URL.',
  };
}

function buildVideoResult(videoId, origin = '') {
  const originParam = origin ? `&origin=${encodeURIComponent(origin)}` : '';
  return {
    ok: true,
    kind: 'video',
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube.com/embed/${videoId}?enablejsapi=1&rel=0&playsinline=1${originParam}`,
  };
}
