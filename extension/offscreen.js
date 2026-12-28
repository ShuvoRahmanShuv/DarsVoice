/**
 * DarsVoice Manifest V3 Offscreen Audio Engine.
 *
 * Uses ONLY standard Web APIs + chrome.runtime messaging (per MV3 offscreen rules).
 * Captures the consented YouTube tab stream, preserves normal original tab playback
 * via originalMonitorGain, streams 16 kHz PCM to Gemini 4 Live Translate via local
 * DarsVoice server ephemeral tokens, and plays 24 kHz translated speech smoothly.
 */

import { PcmPlaybackEngine } from './pcm-playback-engine.js';
import { GeminiLiveTranslateClient } from './gemini-live-client.js';

let serverUrl = 'http://127.0.0.1:3000';
let csrfToken = null;
let captureStream = null;
let captureCtx = null;
let sourceNode = null;
let workletNode = null;
let originalMonitorGain = null;
let silentSinkGain = null;
let pausedByUser = false;

let userOriginalGain = 0.05;
let duckRestoreTimer = null;

const playback = new PcmPlaybackEngine({
  onSpeakingChange: (speaking) => {
    if (!originalMonitorGain || !captureCtx) return;
    if (speaking) {
      clearTimeout(duckRestoreTimer);
      const ducked = Math.min(userOriginalGain, Math.max(0.015, userOriginalGain * 0.3));
      originalMonitorGain.gain.setTargetAtTime(ducked, captureCtx.currentTime, 0.04);
    } else {
      clearTimeout(duckRestoreTimer);
      duckRestoreTimer = setTimeout(() => {
        if (originalMonitorGain && captureCtx) {
          originalMonitorGain.gain.setTargetAtTime(userOriginalGain, captureCtx.currentTime, 0.12);
        }
      }, 450);
    }
  },
});

async function apiJson(pathname, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (csrfToken && (options.method || 'GET').toUpperCase() !== 'GET') {
    headers['x-darsvoice-csrf'] = csrfToken;
  }
  const res = await fetch(`${serverUrl}${pathname}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `DarsVoice server returned HTTP ${res.status}`);
    err.code = data.code || 'HTTP_ERROR';
    throw err;
  }
  return data;
}

function notifyBackground(payload) {
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_STATUS', payload }).catch(() => {});
}

const liveClient = new GeminiLiveTranslateClient({
  requestToken: async ({ targetLanguage, voiceId, lectureTitle, replaceSessionId }) => {
    return apiJson('/api/session/token', {
      method: 'POST',
      body: JSON.stringify({ targetLanguage, voiceId, lectureTitle, replaceSessionId }),
    });
  },
  sendHeartbeat: async (payload) => {
    return apiJson('/api/session/heartbeat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  endSession: async (sessionId) => {
    return apiJson('/api/session/end', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    });
  },
  reportRateLimit: async (sessionId, message) => {
    return apiJson('/api/session/rate-limit', {
      method: 'POST',
      body: JSON.stringify({ sessionId, message, cooldownSeconds: 60 }),
    });
  },
  onAudioChunk: ({ base64Data, sampleRate }) => {
    playback.enqueueBase64Pcm(base64Data, sampleRate);
  },
  onInterrupted: () => {
    playback.flush();
  },
  onStatusChange: ({ state, detail }) => {
    notifyBackground({ detail: detail || state });
  },
  onError: (msg, { fatal } = {}) => {
    if (fatal) {
      teardownAll(msg).finally(() => {
        notifyBackground({ fatalError: msg });
      });
    } else {
      notifyBackground({ detail: msg });
    }
  },
  onQuotaUpdate: (quota) => {
    if (!quota) return;
    const summary = `${quota.rollingTpm.toLocaleString()} / ${quota.freeTierTpmLimit.toLocaleString()} TPM · ${quota.dailyMinutesUsed}/${quota.dailyMinutesLimit} min`;
    notifyBackground({ quotaSummary: summary });
  },
});

async function teardownAudioGraph() {
  if (workletNode) {
    workletNode.port.onmessage = null;
    try { workletNode.disconnect(); } catch {}
    workletNode = null;
  }
  if (sourceNode) {
    try { sourceNode.disconnect(); } catch {}
    sourceNode = null;
  }
  if (originalMonitorGain) {
    try { originalMonitorGain.disconnect(); } catch {}
    originalMonitorGain = null;
  }
  if (silentSinkGain) {
    try { silentSinkGain.disconnect(); } catch {}
    silentSinkGain = null;
  }
  if (captureStream) {
    for (const t of captureStream.getTracks()) {
      t.onended = null;
      t.stop();
    }
    captureStream = null;
  }
  if (captureCtx) {
    try { await captureCtx.close(); } catch {}
    captureCtx = null;
  }
}

async function teardownAll(reason = 'Stopped by user.') {
  playback.flush();
  await liveClient.stop({ reason, pauseMode: false, flushDelayMs: 0 });
  await teardownAudioGraph();
  await playback.close();
}

async function startCaptureAndTranslate(cfg) {
  await teardownAll('Restarting');

  serverUrl = String(cfg.serverUrl || 'http://127.0.0.1:3000').replace(/\/+$/, '');

  // 1. Fetch server bootstrap & per-boot CSRF token (verify local DarsVoice server is running)
  let boot;
  try {
    boot = await apiJson('/api/bootstrap');
  } catch {
    throw new Error(
      `Could not reach local DarsVoice server at ${serverUrl}. Start DarsVoice first ("npm start") and retry.`
    );
  }
  if (!boot.apiKeyConfigured) {
    throw new Error('GEMINI_API_KEY is missing in DarsVoice/.env on your local server.');
  }
  csrfToken = boot.csrfToken;

  // 2. Capture YouTube tab audio via Chrome tabCapture mediaStreamId
  captureStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: cfg.streamId,
      },
    },
    video: false,
  });

  const audioTrack = captureStream.getAudioTracks()[0];
  if (!audioTrack) {
    await teardownAudioGraph();
    throw new Error('Captured tab returned no audio track.');
  }
  audioTrack.onended = () => {
    teardownAll('YouTube tab capture ended.').finally(() => {
      notifyBackground({ fatalError: 'YouTube tab audio stream ended.' });
    });
  };

  // 3. Build Web Audio graph preserving normal tab playback + 16 kHz PCM capture
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  captureCtx = new AudioCtx();
  await captureCtx.audioWorklet.addModule(chrome.runtime.getURL('pcm-capture-worklet.js'));

  sourceNode = captureCtx.createMediaStreamSource(captureStream);
  workletNode = new AudioWorkletNode(captureCtx, 'pcm16k-capture-processor');

  // Preserve original YouTube audio through the audio graph (default 5%, auto-ducked during translation)
  originalMonitorGain = captureCtx.createGain();
  userOriginalGain = Math.max(0, Math.min(1, Number(cfg.originalVolume ?? 5) / 100));
  originalMonitorGain.gain.value = userOriginalGain;
  sourceNode.connect(originalMonitorGain);
  originalMonitorGain.connect(captureCtx.destination);

  // Full-strength signal into 16 kHz capture worklet
  silentSinkGain = captureCtx.createGain();
  silentSinkGain.gain.value = 0;
  sourceNode.connect(workletNode);
  workletNode.connect(silentSinkGain);
  silentSinkGain.connect(captureCtx.destination);

  workletNode.port.onmessage = (event) => {
    const { pcmBuffer, rms } = event.data || {};
    if (!pcmBuffer) return;
    if (liveClient.state === 'live' && !pausedByUser) {
      liveClient.sendPcm16kChunk(pcmBuffer, rms);
    }
  };

  if (captureCtx.state === 'suspended') {
    await captureCtx.resume();
  }

  await playback.ensureRunning();
  playback.setVolume(Math.max(0, Math.min(1, Number(cfg.translatedVolume ?? 100) / 100)));
  playback.resetSessionMetrics();

  await liveClient.start({
    targetLanguage: cfg.targetLanguage === 'bn' ? 'bn' : 'en',
    voiceId: cfg.voiceId || 'auto',
    lectureTitle: cfg.lectureTitle || 'YouTube Lecture',
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  (async () => {
    try {
      if (message.type === 'OFFSCREEN_START') {
        await startCaptureAndTranslate(message.payload || {});
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'OFFSCREEN_STOP') {
        await teardownAll(message.payload?.reason || 'Stopped by user.');
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'OFFSCREEN_SET_PAUSED') {
        pausedByUser = Boolean(message.payload?.paused);
        await playback.setPaused(pausedByUser);
        if (pausedByUser) {
          playback.flush();
        }
        sendResponse({ ok: true, paused: pausedByUser });
        return;
      }

      if (message.type === 'OFFSCREEN_SET_VOLUME') {
        const p = message.payload || {};
        if (originalMonitorGain && captureCtx && p.originalVolume !== undefined) {
          userOriginalGain = Math.max(0, Math.min(1, Number(p.originalVolume) / 100));
          originalMonitorGain.gain.setTargetAtTime(
            playback.isSpeaking ? Math.min(userOriginalGain, Math.max(0.015, userOriginalGain * 0.3)) : userOriginalGain,
            captureCtx.currentTime,
            0.015
          );
        }
        if (p.translatedVolume !== undefined) {
          playback.setVolume(Math.max(0, Math.min(1, Number(p.translatedVolume) / 100)));
        }
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: `Unknown offscreen command: ${message.type}` });
    } catch (err) {
      await teardownAll(err.message || 'Offscreen failure');
      sendResponse({ ok: false, error: err.message || 'Offscreen capture error' });
    }
  })();

  return true;
});
