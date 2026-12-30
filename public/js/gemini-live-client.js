import { bytesToBase64 } from './pcm-utils.js';

const HEARTBEAT_INTERVAL_MS = 10_000;
const VOICE_WATCHDOG_SPEECH_SEC = 18;
const MAX_RECOVERY_ATTEMPTS = 4;
const PROACTIVE_RENEW_LEAD_MS = 120_000; // Renew ephemeral token 2 min before expiry for 1–3+ hour lectures

function parseSampleRateFromMime(mimeType) {
  if (!mimeType) return 24000;
  const match = String(mimeType).match(/rate=(\d+)/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 48000) return parsed;
  }
  return 24000;
}

async function decodeWsPayload(data) {
  if (typeof data === 'string') return JSON.parse(data);
  if (data instanceof Blob) return JSON.parse(await data.text());
  if (data instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(data));
  if (ArrayBuffer.isView(data)) return JSON.parse(new TextDecoder().decode(data));
  return null;
}

/**
 * Manages the constrained ephemeral-token WebSocket lifecycle for gemini-4-live-translate.
 * Enforces single active connection, GoAway proactive refresh, clean stop/pause release,
 * quota heartbeat reporting, and honest voice-output failure detection.
 */
export class GeminiLiveTranslateClient {
  constructor({
    requestToken,
    sendHeartbeat,
    endSession,
    reportRateLimit,
    onAudioChunk,
    onInterrupted,
    onTranscript,
    onStatusChange,
    onError,
    onQuotaUpdate,
    onDiagnostic,
  }) {
    this.requestToken = requestToken;
    this.sendHeartbeat = sendHeartbeat;
    this.endSession = endSession;
    this.reportRateLimit = reportRateLimit;
    this.onAudioChunk = onAudioChunk;
    this.onInterrupted = onInterrupted || (() => {});
    this.onTranscript = onTranscript || (() => {});
    this.onStatusChange = onStatusChange || (() => {});
    this.onError = onError || (() => {});
    this.onQuotaUpdate = onQuotaUpdate || (() => {});
    this.onDiagnostic = onDiagnostic || (() => {});

    this.ws = null;
    this.sessionId = null;
    this.sourceLanguage = 'ar';
    this.targetLanguage = 'en';
    this.voiceId = 'auto';
    this.model = 'models/gemini-4-live-translate';
    this.expireTime = null;
    this.state = 'idle'; // idle | connecting | live | reconnecting | paused | error
    this.setupReady = false;
    this.generation = 0; // Guards against stale sockets ever emitting audio or reconnects
    this.recoveryAttempts = 0;
    this.recoveryTimer = null;
    this.heartbeatTimer = null;
    this.proactiveRenewTimer = null;
    this.refreshInFlight = false;
    this.renewalCount = 0;
    this.sessionStartedAtMs = null;
    this.lectureTitle = '';
    this.activeBookId = null;
    this.rollingArabicContext = [];
    this.rollingTranslatedContext = [];

    // Telemetry & watchdog counters
    this.pendingAudioSec = 0;
    this.speechSentSinceAudioSec = 0;
    this.totalInputAudioSec = 0;
    this.totalOutputAudioChunks = 0;
    this.reportedPromptTokens = 0;
    this.reportedResponseTokens = 0;
    this.firstSpeechSentAtMs = null;
    this.firstAudioLatencyMs = null;
    this.watchdogTriggered = false;
  }

  async start({ sourceLanguage = 'ar', targetLanguage, voiceId = 'auto', lectureTitle = '', activeBookId = null }) {
    this._clearTimers();
    await this._closeActiveSocket({ sendStreamEnd: false, releaseServerSession: true });

    this.sourceLanguage = ['ar', 'bn', 'en', 'auto'].includes(sourceLanguage) ? sourceLanguage : 'ar';
    this.targetLanguage = targetLanguage;
    this.voiceId = voiceId;
    this.lectureTitle = lectureTitle || '';
    this.activeBookId = activeBookId || null;
    this.recoveryAttempts = 0;
    this.renewalCount = 0;
    this.sessionStartedAtMs = Date.now();
    this.rollingArabicContext = [];
    this.rollingTranslatedContext = [];
    this.watchdogTriggered = false;
    this.speechSentSinceAudioSec = 0;
    this.totalInputAudioSec = 0;
    this.totalOutputAudioChunks = 0;
    this.firstSpeechSentAtMs = null;
    this.firstAudioLatencyMs = null;
    this.reportedPromptTokens = 0;
    this.reportedResponseTokens = 0;

    await this._connect({ replaceSessionId: null, isRecovery: false });
  }

  /**
   * Stops the active session cleanly and guarantees no auto-reconnect.
   */
  async stop({ reason = 'Stopped', pauseMode = false, flushDelayMs = 0 } = {}) {
    this.generation += 1;
    this._clearTimers();
    this.refreshInFlight = false;

    if (flushDelayMs > 0 && this.ws && this.ws.readyState === WebSocket.OPEN && this.setupReady) {
      try {
        this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      } catch {
        // Ignore send error during teardown
      }
      await new Promise((r) => setTimeout(r, flushDelayMs));
    }

    await this._closeActiveSocket({ sendStreamEnd: false, releaseServerSession: true });
    this._setState(pauseMode ? 'paused' : 'idle', reason);
  }

  /**
   * Streams one 100 ms 16 kHz Int16 LE mono PCM frame to Gemini 4 Live Translate.
   */
  sendPcm16kChunk(int16Buffer, rms = 0) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupReady) {
      return false;
    }

    const bytes =
      int16Buffer instanceof Uint8Array
        ? int16Buffer
        : new Uint8Array(
            int16Buffer instanceof ArrayBuffer ? int16Buffer : int16Buffer.buffer,
            int16Buffer.byteOffset || 0,
            int16Buffer.byteLength
          );

    if (bytes.byteLength === 0) return false;

    const durationSec = bytes.byteLength / (16000 * 2);
    const payload = {
      realtimeInput: {
        audio: {
          data: bytesToBase64(bytes),
          mimeType: 'audio/pcm;rate=16000',
        },
      },
    };

    try {
      this.ws.send(JSON.stringify(payload));
    } catch (err) {
      this.onError(`Failed to send Arabic audio chunk: ${err.message}`, { fatal: false });
      return false;
    }

    this.pendingAudioSec += durationSec;
    this.totalInputAudioSec += durationSec;

    // Watchdog: track real spoken Arabic input without corresponding translated voice output
    if (rms >= 0.012) {
      if (this.firstSpeechSentAtMs === null) {
        this.firstSpeechSentAtMs = performance.now();
      }
      this.speechSentSinceAudioSec += durationSec;
      if (
        !this.watchdogTriggered &&
        this.totalOutputAudioChunks === 0 &&
        this.speechSentSinceAudioSec >= VOICE_WATCHDOG_SPEECH_SEC
      ) {
        this.watchdogTriggered = true;
        this.onError(
          'Arabic audio has been streaming for over 18 seconds, but Gemini has not returned spoken translated audio yet. Verify the captured tab is playing clear Arabic speech (not muted in the YouTube player) and check connection/quota status. Captions will NOT be substituted for missing voice output.',
          { fatal: false, code: 'VOICE_OUTPUT_STALLED' }
        );
      }
    }

    return true;
  }

  async _connect({ replaceSessionId, isRecovery }) {
    const myGen = ++this.generation;
    this.setupReady = false;
    this._setState(
      isRecovery ? 'reconnecting' : 'connecting',
      isRecovery ? `Reconnecting session (attempt ${this.recoveryAttempts}/${MAX_RECOVERY_ATTEMPTS})...` : 'Minting short-lived ephemeral token...'
    );

    let minted;
    try {
      minted = await this.requestToken({
        sourceLanguage: this.sourceLanguage,
        targetLanguage: this.targetLanguage,
        voiceId: this.voiceId,
        lectureTitle: this.lectureTitle,
        activeBookId: this.activeBookId,
        replaceSessionId,
      });
    } catch (err) {
      if (myGen !== this.generation) return;
      this._setState('error', err.message || 'Could not start translation session.');
      this.onError(err.message || 'Could not mint ephemeral session token.', {
        fatal: true,
        code: err.code || 'TOKEN_FAILED',
      });
      return;
    }

    if (myGen !== this.generation) {
      // User stopped while token request was in flight — release quota slot immediately
      if (minted?.sessionId) {
        this.endSession(minted.sessionId).catch(() => {});
      }
      return;
    }

    this.sessionId = minted.sessionId;
    this.model = minted.model;
    this.expireTime = minted.expireTime;
    if (minted.quota) this.onQuotaUpdate(minted.quota);
    this.onDiagnostic('api_accepted', `Ephemeral token minted for ${this.model} (${this.targetLanguage}, voice=${this.voiceId})`);

    this._setState(
      isRecovery ? 'reconnecting' : 'connecting',
      'Connecting to Gemini 4 Live Translate...'
    );

    const ws = new WebSocket(minted.wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (myGen !== this.generation || this.ws !== ws) {
        try {
          ws.close(1000, 'Stale socket');
        } catch {
          // Ignore
        }
        return;
      }

      // Send minimal setup frame; server enforces locked bidiGenerateContentSetup from ephemeral token.
      ws.send(
        JSON.stringify({
          setup: {
            model: this.model,
          },
        })
      );
    };

    ws.onmessage = async (event) => {
      if (myGen !== this.generation || this.ws !== ws) return;

      let msg;
      try {
        msg = await decodeWsPayload(event.data);
      } catch (err) {
        this.onError(`Failed to parse Gemini Live message: ${err.message}`, { fatal: false });
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.setupComplete !== undefined) {
        this.setupReady = true;
        this.recoveryAttempts = 0;
        this._startHeartbeat(myGen);
        this._scheduleProactiveRenewal(myGen);
        this.onDiagnostic('ws_setup_complete', `Gemini Live setupComplete (${this.targetLanguage}, male voice=${this.voiceId})`);
        this._setState('live', `Live translating Arabic -> ${this.targetLanguage.toUpperCase()}`);
        return;
      }

      if (msg.usageMetadata) {
        if (Number.isFinite(msg.usageMetadata.promptTokenCount)) {
          this.reportedPromptTokens = msg.usageMetadata.promptTokenCount;
        }
        if (Number.isFinite(msg.usageMetadata.responseTokenCount)) {
          this.reportedResponseTokens = msg.usageMetadata.responseTokenCount;
        }
      }

      if (msg.goAway) {
        const timeLeft = msg.goAway.timeLeft || 'soon';
        this._handleGoAway(myGen, timeLeft);
        return;
      }

      const sc = msg.serverContent;
      if (!sc) return;

      if (sc.interrupted) {
        this.onInterrupted();
      }

      if (sc.modelTurn?.parts && Array.isArray(sc.modelTurn.parts)) {
        for (const part of sc.modelTurn.parts) {
          const inline = part?.inlineData;
          if (inline?.data) {
            const sampleRate = parseSampleRateFromMime(inline.mimeType);
            if (this.firstAudioLatencyMs === null && this.firstSpeechSentAtMs !== null) {
              this.firstAudioLatencyMs = Math.round(performance.now() - this.firstSpeechSentAtMs);
            }
            this.totalOutputAudioChunks += 1;
            this.speechSentSinceAudioSec = 0;
            this.watchdogTriggered = false;
            const approxBytes = Math.floor((inline.data.length * 3) / 4);
            this.onDiagnostic('output_audio_chunk', {
              bytes: approxBytes,
              firstAudioLatencyMs: this.firstAudioLatencyMs,
            });
            this.onAudioChunk({
              base64Data: inline.data,
              sampleRate,
              firstAudioLatencyMs: this.firstAudioLatencyMs,
            });
          }
        }
      }

      if (sc.inputTranscription?.text) {
        this.rollingArabicContext.push(sc.inputTranscription.text.trim());
        if (this.rollingArabicContext.length > 12) this.rollingArabicContext.shift();
        this.onTranscript({
          source: 'arabic',
          text: sc.inputTranscription.text,
          languageCode: sc.inputTranscription.languageCode || 'ar',
        });
      }

      if (sc.outputTranscription?.text) {
        this.rollingTranslatedContext.push(sc.outputTranscription.text.trim());
        if (this.rollingTranslatedContext.length > 12) this.rollingTranslatedContext.shift();
        this.onTranscript({
          source: 'translated',
          text: sc.outputTranscription.text,
          languageCode: sc.outputTranscription.languageCode || this.targetLanguage,
        });
      }
    };

    ws.onerror = () => {
      if (myGen !== this.generation || this.ws !== ws) return;
      // Actual code/reason arrives in onclose; surface non-fatal indicator only here.
    };

    ws.onclose = (event) => {
      if (myGen !== this.generation || this.ws !== ws) return;

      this.ws = null;
      this.setupReady = false;
      this._clearHeartbeat();

      const closedSessionId = this.sessionId;
      this.sessionId = null;

      const reason = (event.reason || '').trim();
      const lowerReason = reason.toLowerCase();
      const isQuotaError =
        lowerReason.includes('quota') ||
        lowerReason.includes('resource_exhausted') ||
        lowerReason.includes('rate limit') ||
        lowerReason.includes('too many requests') ||
        lowerReason.includes('429');

      if (isQuotaError) {
        this.reportRateLimit(closedSessionId, reason || 'Gemini Free Tier quota exhausted.').then(
          (res) => {
            if (res?.quota) this.onQuotaUpdate(res.quota);
          }
        ).catch(() => {});
        this._setState('error', 'Free-tier rate limit reached.');
        this.onError(
          `Gemini Free Tier quota/rate limit reached (WS ${event.code}: ${reason}). Wait for the cooldown before restarting.`,
          { fatal: true, code: 'RESOURCE_EXHAUSTED' }
        );
        return;
      }

      if (closedSessionId) {
        this.endSession(closedSessionId).then((res) => {
          const q = res?.quota || res?.status;
          if (q) this.onQuotaUpdate(q);
        }).catch(() => {});
      }

      if (event.code === 1000) {
        this._setState('idle', 'Session closed cleanly.');
        return;
      }

      // Non-recoverable client/setup errors (1007 Invalid Argument or auth rejection)
      if (event.code === 1007 || lowerReason.includes('api key') || lowerReason.includes('permission')) {
        this._setState('error', `Rejected by Gemini API (WS ${event.code}).`);
        this.onError(
          `Gemini Live Translate rejected the session (WS ${event.code}${reason ? `: ${reason}` : ''}). Verify your API key and model access.`,
          { fatal: true, code: `WS_${event.code}` }
        );
        return;
      }

      // Recoverable unexpected disconnect (network blip, 120s idle 1008, server 1011 reset)
      if (this.recoveryAttempts < MAX_RECOVERY_ATTEMPTS) {
        this.recoveryAttempts += 1;
        const backoffMs = 1500 * Math.pow(2, this.recoveryAttempts - 1);
        this._setState(
          'reconnecting',
          `Connection interrupted (WS ${event.code}). Reconnecting in ${(backoffMs / 1000).toFixed(1)}s...`
        );
        this.recoveryTimer = setTimeout(() => {
          if (myGen !== this.generation) return;
          this._connect({ replaceSessionId: null, isRecovery: true });
        }, backoffMs);
        return;
      }

      this._setState('error', `Disconnected (WS ${event.code}).`);
      this.onError(
        `Translation session lost after ${MAX_RECOVERY_ATTEMPTS} reconnect attempts (WS ${event.code}${reason ? `: ${reason}` : ''}). Click Start Translation to reconnect.`,
        { fatal: true, code: `WS_${event.code}` }
      );
    };
  }

  async _handleGoAway(myGen, timeLeft) {
    if (this.refreshInFlight || myGen !== this.generation) return;
    this.refreshInFlight = true;
    this._clearProactiveRenewal();
    this.renewalCount += 1;
    this._setState(
      'reconnecting',
      `Refreshing continuous session (#${this.renewalCount}, ${timeLeft})...`
    );

    const prevSessionId = this.sessionId;
    await this._closeActiveSocket({ sendStreamEnd: true, releaseServerSession: false });
    this.refreshInFlight = false;

    if (myGen !== this.generation) return;
    await this._connect({ replaceSessionId: prevSessionId, isRecovery: true });
  }

  _scheduleProactiveRenewal(myGen) {
    this._clearProactiveRenewal();
    if (!this.expireTime) return;
    const expireMs = Date.parse(this.expireTime);
    if (!Number.isFinite(expireMs)) return;
    const delayMs = Math.max(15_000, expireMs - Date.now() - PROACTIVE_RENEW_LEAD_MS);
    this.proactiveRenewTimer = setTimeout(() => {
      if (myGen !== this.generation || this.state !== 'live') return;
      this._handleGoAway(myGen, 'proactive pre-expiry renewal');
    }, delayMs);
  }

  _clearProactiveRenewal() {
    if (this.proactiveRenewTimer) {
      clearTimeout(this.proactiveRenewTimer);
      this.proactiveRenewTimer = null;
    }
  }

  getRollingContext() {
    return {
      arabic: this.rollingArabicContext.slice(),
      translated: this.rollingTranslatedContext.slice(),
    };
  }

  _startHeartbeat(myGen) {
    this._clearHeartbeat();
    this.heartbeatTimer = setInterval(async () => {
      if (myGen !== this.generation || !this.sessionId) return;
      const delta = this.pendingAudioSec;
      this.pendingAudioSec = 0;
      try {
        const res = await this.sendHeartbeat({
          sessionId: this.sessionId,
          deltaAudioSeconds: delta,
          reportedPromptTokens: this.reportedPromptTokens,
          reportedResponseTokens: this.reportedResponseTokens,
        });
        const q = res?.quota || res?.status;
        if (q) this.onQuotaUpdate(q);
        if (res?.warning) {
          this.onError(res.warning, { fatal: false, code: 'QUOTA_WARNING' });
        }
      } catch {
        // Non-fatal telemetry tick
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  _clearHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _clearTimers() {
    this._clearHeartbeat();
    this._clearProactiveRenewal();
    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  async _closeActiveSocket({ sendStreamEnd, releaseServerSession }) {
    const ws = this.ws;
    const sid = this.sessionId;
    this.ws = null;
    this.setupReady = false;

    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (sendStreamEnd && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        }
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Client stop');
        }
      } catch {
        // Ignore close errors
      }
    }

    if (releaseServerSession && sid) {
      this.sessionId = null;
      try {
        const res = await this.endSession(sid);
        const q = res?.quota || res?.status;
        if (q) this.onQuotaUpdate(q);
      } catch {
        // Best-effort release
      }
    }
  }

  _setState(nextState, detail = '') {
    this.state = nextState;
    this.onStatusChange({
      state: nextState,
      detail,
      expireTime: this.expireTime,
      firstAudioLatencyMs: this.firstAudioLatencyMs,
      renewalCount: this.renewalCount,
      sessionStartedAtMs: this.sessionStartedAtMs,
    });
  }
}
