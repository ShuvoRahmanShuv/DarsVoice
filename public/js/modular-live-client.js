import { bytesToBase64, base64ToBytes } from './pcm-utils.js';

const MIN_SPEECH_BUFFER_SEC = 3.6;
const MAX_SPEECH_BUFFER_SEC = 8.0;
const PAUSE_FLUSH_FRAMES = 5; // 500 ms pause triggers chunk flush
const FORCED_CUT_OVERLAP_FRAMES = 5; // 500 ms lookback tail kept ONLY on forced max-length cuts
const SPEECH_RMS_THRESHOLD = 0.008;
const INITIAL_LEAD_SEC = 0.05;

/**
 * Mode B — Real Modular Studio Translation Client.
 *
 * Buffers incoming 100 ms 16 kHz Int16 LE mono PCM frames into natural speech
 * chunks, sends real audio to /api/modular/translate-chunk (Gemini Flash-Lite
 * ASR + Stage 2 Islamic KB + Theological Safety Gate + Gemini 3.8 Studio Male TTS
 * or local ONNX male TTS), decodes returned WAV via AudioContext.decodeAudioData(),
 * and plays through: BufferSource -> GainNode -> AnalyserNode -> destination.
 */
export class ModularStudioTranslateClient {
  constructor({
    translateChunk,
    onStatusChange,
    onResult,
    onSpeakingChange,
    onPlaybackStarted,
    onPlaybackCompleted,
    onError,
    onDiagnostic,
    onMeter,
    onExternalWavPlayback,
  }) {
    this.onExternalWavPlayback = onExternalWavPlayback || null;
    this.translateChunk = translateChunk;
    this.onStatusChange = onStatusChange || (() => {});
    this.onResult = onResult || (() => {});
    this.onSpeakingChange = onSpeakingChange || (() => {});
    this.onPlaybackStarted = onPlaybackStarted || (() => {});
    this.onPlaybackCompleted = onPlaybackCompleted || (() => {});
    this.onError = onError || (() => {});
    this.onDiagnostic = onDiagnostic || (() => {});
    this.onMeter = onMeter || (() => {});

    this.state = 'idle'; // idle | live | paused | error
    this.sourceLanguage = 'ar';
    this.targetLanguage = 'en';
    this.voiceId = 'gemini_charon';
    this.speed = 1.0;
    this.style = 'calm';
    this.lectureTitle = '';
    this.activeBookId = null;

    this.pcmFrames = [];
    this.bufferedSec = 0;
    this.speechFramesInBuf = 0;
    this.quietStreak = 0;
    this.totalInputSamples = 0;
    this.bufStartSample = null;
    this.rollingArabicContext = [];
    this.rollingSourceContext = [];
    this.rollingTargetContext = [];
    this.sessionGlossary = [];

    this.queue = [];
    this.inFlight = false;
    this.generation = 0;
    this.firstSpeechSentAtMs = null;
    this.firstAudioLatencyMs = null;
    this.totalOutputBytes = 0;
    this.totalDecodedSamples = 0;
    this.totalOutputSeconds = 0;
    this.lastDestinationRms = 0;
    this.peakDestinationRms = 0;

    // Dedicated Web Audio playback graph (native sample rate + post-gain AnalyserNode)
    this.ctx = null;
    this.gainNode = null;
    this.analyser = null;
    this.timeDomainBuf = null;
    this.volume = 1.0;
    this.muted = false;
    this.playbackRate = 1.0;
    this.nextStartTime = 0;
    this.activeSources = new Set();
    this.isPlaying = false;
  }

  _initGraphSync() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.72;
      this.timeDomainBuf = new Float32Array(this.analyser.fftSize);

      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.ctx.onstatechange = () => this.onDiagnostic('audio_context', this.ctx?.state || 'closed');
    }
  }

  unlockSync() {
    try {
      this._initGraphSync();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.onDiagnostic('audio_context', this.ctx.state);
      return this.ctx.state;
    } catch {
      return 'error';
    }
  }

  async ensureAudioContext() {
    this._initGraphSync();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.onDiagnostic('audio_context', this.ctx.state);
    return this.ctx.state;
  }

  setVolume(val) {
    const clamped = Math.max(0, Math.min(1, Number(val) || 0));
    this.volume = clamped;
    this._applyGain();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._applyGain();
  }

  _applyGain() {
    if (this.gainNode && this.ctx) {
      const target = this.muted ? 0 : this.volume;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    }
  }

  setPlaybackRate(rate) {
    const clamped = Math.max(0.75, Math.min(1.35, Number(rate) || 1.0));
    this.playbackRate = clamped;
    this.speed = clamped;
    for (const src of this.activeSources) {
      try {
        src.playbackRate.value = clamped;
      } catch {}
    }
  }

  getOutputDestinationRms() {
    if (!this.analyser || !this.timeDomainBuf || !this.isPlaying) return 0;
    this.analyser.getFloatTimeDomainData(this.timeDomainBuf);
    let sq = 0;
    for (let i = 0; i < this.timeDomainBuf.length; i += 1) {
      sq += this.timeDomainBuf[i] * this.timeDomainBuf[i];
    }
    const rms = Math.sqrt(sq / this.timeDomainBuf.length);
    this.lastDestinationRms = rms;
    if (rms > this.peakDestinationRms) this.peakDestinationRms = rms;
    return rms;
  }

  getFrequencyData(targetArray) {
    if (!this.analyser || !targetArray || !this.isPlaying) return false;
    this.analyser.getByteFrequencyData(targetArray);
    return true;
  }

  async start({ sourceLanguage = 'ar', targetLanguage, voiceId, style = 'calm', speed = 1.0, lectureTitle = '', activeBookId = null }) {
    this.generation += 1;
    this._resetBuffers();
    this.flushPlayback();
    await this.ensureAudioContext();

    this.sourceLanguage = ['ar', 'bn', 'en', 'auto'].includes(sourceLanguage) ? sourceLanguage : 'ar';
    this.targetLanguage = targetLanguage === 'bn' ? 'bn' : 'en';
    this.voiceId = voiceId || 'gemini_charon';
    this.style = style || 'calm';
    this.speed = Math.max(0.75, Math.min(1.35, Number(speed) || 1.0));
    this.playbackRate = this.speed;
    this.lectureTitle = lectureTitle || '';
    this.activeBookId = activeBookId || null;
    this.rollingArabicContext = [];
    this.rollingSourceContext = [];
    this.rollingTargetContext = [];
    this.sessionGlossary = [];
    this.firstSpeechSentAtMs = null;
    this.firstAudioLatencyMs = null;
    this.totalInputSamples = 0;
    this.bufStartSample = null;
    this.totalOutputBytes = 0;
    this.totalDecodedSamples = 0;
    this.totalOutputSeconds = 0;
    this.lastDestinationRms = 0;
    this.peakDestinationRms = 0;
    this.state = 'live';

    this.onStatusChange({
      state: 'waiting',
      detail: `Mode B ready (${this.sourceLanguage.toUpperCase()} -> ${this.targetLanguage.toUpperCase()} · ${this.voiceId}) — waiting for speech...`,
    });
    this.onDiagnostic('api_accepted', `Modular Studio ready: ${this.sourceLanguage}->${this.targetLanguage}, male voice=${this.voiceId}`);
  }

  async stop(reason = 'Stopped') {
    this.generation += 1;
    this._resetBuffers();
    this.flushPlayback();
    this.state = 'idle';
    this.onStatusChange({ state: 'idle', detail: reason });
  }

  async setPaused(paused) {
    if (paused) {
      this.state = 'paused';
      if (this.ctx && this.ctx.state === 'running') {
        await this.ctx.suspend();
      }
      this.onStatusChange({ state: 'paused', detail: 'Modular Studio paused.' });
    } else if (this.state === 'paused') {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.state = 'live';
      this.onStatusChange({ state: 'waiting', detail: `Resumed Mode B (${this.voiceId}) — listening...` });
    }
  }

  pushPcm16kChunk(int16Buffer, rms = 0) {
    if (this.state !== 'live') return;
    const bytes =
      int16Buffer instanceof Uint8Array
        ? int16Buffer
        : new Uint8Array(
            int16Buffer instanceof ArrayBuffer ? int16Buffer : int16Buffer.buffer,
            int16Buffer.byteOffset || 0,
            int16Buffer.byteLength
          );
    if (bytes.byteLength === 0) return;

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const durSec = copy.byteLength / (16000 * 2);
    if (this.pcmFrames.length === 0) {
      this.bufStartSample = this.totalInputSamples;
    }
    this.totalInputSamples += Math.floor(copy.byteLength / 2);

    this.pcmFrames.push(copy);
    this.bufferedSec += durSec;

    if (rms >= SPEECH_RMS_THRESHOLD) {
      this.speechFramesInBuf += 1;
      this.quietStreak = 0;
      if (!this.inFlight && this.speechFramesInBuf % 6 === 0 && !this.isPlaying) {
        this.onStatusChange({
          state: 'buffering',
          detail: `Buffering Arabic phrase (${this.bufferedSec.toFixed(1)}s captured)...`,
        });
      }
    } else {
      this.quietStreak += 1;
    }

    const pauseReady =
      this.bufferedSec >= MIN_SPEECH_BUFFER_SEC &&
      this.speechFramesInBuf >= 5 &&
      this.quietStreak >= PAUSE_FLUSH_FRAMES;
    const maxReady = this.bufferedSec >= MAX_SPEECH_BUFFER_SEC && this.speechFramesInBuf >= 5;

    if (pauseReady || maxReady) {
      this._enqueueBufferedChunk({ keepTailOverlap: !pauseReady && maxReady });
    } else if (this.bufferedSec >= MAX_SPEECH_BUFFER_SEC && this.speechFramesInBuf < 5) {
      this.pcmFrames = [];
      this.bufferedSec = 0;
      this.speechFramesInBuf = 0;
      this.quietStreak = 0;
    }
  }

  flushPendingSpeech() {
    if (this.state === 'live' && this.speechFramesInBuf >= 4 && this.bufferedSec >= 1.2) {
      this._enqueueBufferedChunk();
    }
  }

  _resetBuffers() {
    this.pcmFrames = [];
    this.bufferedSec = 0;
    this.speechFramesInBuf = 0;
    this.quietStreak = 0;
    this.bufStartSample = null;
    this.queue = [];
    this.inFlight = false;
  }

  _enqueueBufferedChunk({ keepTailOverlap = false } = {}) {
    const totalBytes = this.pcmFrames.reduce((acc, f) => acc + f.byteLength, 0);
    const merged = new Uint8Array(totalBytes);
    let off = 0;
    for (const f of this.pcmFrames) {
      merged.set(f, off);
      off += f.byteLength;
    }
    const startMs = Math.round(((this.bufStartSample ?? 0) / 16000) * 1000);
    const rawEndMs = Math.round((this.totalInputSamples / 16000) * 1000);
    const endMs = Math.max(startMs + 100, rawEndMs);

    if (keepTailOverlap && this.pcmFrames.length > FORCED_CUT_OVERLAP_FRAMES) {
      const tail = this.pcmFrames.slice(-FORCED_CUT_OVERLAP_FRAMES);
      const tailBytes = tail.reduce((acc, f) => acc + f.byteLength, 0);
      this.pcmFrames = tail;
      this.bufferedSec = tailBytes / (16000 * 2);
      this.bufStartSample = Math.max(0, this.totalInputSamples - Math.floor(tailBytes / 2));
      this.speechFramesInBuf = Math.min(2, tail.length);
    } else {
      this.pcmFrames = [];
      this.bufferedSec = 0;
      this.bufStartSample = null;
      this.speechFramesInBuf = 0;
    }
    this.quietStreak = 0;

    if (this.queue.length >= 2) this.queue.shift();
    this.queue.push({ pcm: merged, startMs, endMs });
    this._drainQueue();
  }

  async _drainQueue() {
    if (this.inFlight || this.queue.length === 0 || this.state !== 'live') return;
    const myGen = this.generation;
    const item = this.queue.shift();
    const pcmBytes = item.pcm;
    const segmentTiming = {
      startMs: item.startMs,
      endMs: item.endMs,
      timingVerified: true,
    };
    this.inFlight = true;

    if (this.firstSpeechSentAtMs === null) {
      this.firstSpeechSentAtMs = performance.now();
    }

    this.onStatusChange({
      state: 'buffering',
      detail: `ASR -> Stage 2 KB -> Safety Gate -> ${this.voiceId}...`,
    });

    try {
      const res = await this.translateChunk({
        pcm16kBase64: bytesToBase64(pcmBytes),
        sourceLanguage: this.sourceLanguage,
        targetLanguage: this.targetLanguage,
        voiceId: this.voiceId,
        speed: this.speed,
        style: this.style,
        activeBookId: this.activeBookId,
        lectureTitle: this.lectureTitle,
        rollingArabicContext: this.rollingArabicContext.slice(-4),
        rollingSourceContext: this.rollingSourceContext.slice(-4),
        rollingTargetContext: this.rollingTargetContext.slice(-3),
        sessionGlossary: this.sessionGlossary.slice(-16),
      });

      if (myGen !== this.generation || this.state !== 'live') return;

      if (res.skippedSilent) {
        this.onStatusChange({ state: 'waiting', detail: res.reason || 'Waiting for speech...' });
        return;
      }

      const srcTxt = res.sourceTranscript || res.arabic || '';
      if (srcTxt) {
        this.rollingArabicContext.push(srcTxt);
        this.rollingSourceContext.push(srcTxt);
        if (this.rollingArabicContext.length > 8) this.rollingArabicContext.shift();
        if (this.rollingSourceContext.length > 8) this.rollingSourceContext.shift();
      }
      if (res.translation && !res.blocked) {
        this.rollingTargetContext.push(res.translation);
        if (this.rollingTargetContext.length > 6) this.rollingTargetContext.shift();
      }
      if (Array.isArray(res.sessionGlossary)) {
        this.sessionGlossary = res.sessionGlossary.slice(-16);
      }

      this.onResult({ ...res, segmentTiming });

      if (res.blocked || !res.audioBase64) {
        this.onStatusChange({
          state: 'waiting',
          detail: `Safety Gate held uncertain segment (${res.safety?.status || 'REVIEW'}). Original audio kept available.`,
        });
        return;
      }

      const wavBytes = base64ToBytes(res.audioBase64);
      if (this.firstAudioLatencyMs === null && this.firstSpeechSentAtMs !== null) {
        this.firstAudioLatencyMs = Math.round(performance.now() - this.firstSpeechSentAtMs);
      }
      this.totalOutputBytes += wavBytes.byteLength;

      // Windows 11 Tauri host-process playback hook (zero WebView2 feedback!)
      if (typeof this.onExternalWavPlayback === 'function') {
        const played = await this.onExternalWavPlayback(wavBytes, res);
        if (played) {
          this.onDiagnostic('output_audio_chunk', {
            bytes: wavBytes.byteLength,
            samples: played.samples || 0,
            durationSec: played.durationSec || 0,
            firstAudioLatencyMs: this.firstAudioLatencyMs,
          });
          this.onStatusChange({
            state: 'live',
            detail: `Playing ${res.engine?.voiceId} via host audio (${res.timings?.totalMs} ms)`,
            firstAudioLatencyMs: this.firstAudioLatencyMs,
          });
          return;
        }
      }

      const decoded = await this._scheduleWavPlayback(wavBytes, myGen);
      this.onDiagnostic('output_audio_chunk', {
        bytes: wavBytes.byteLength,
        samples: decoded?.samples || 0,
        durationSec: decoded?.durationSec || 0,
        firstAudioLatencyMs: this.firstAudioLatencyMs,
      });

      this.onStatusChange({
        state: 'live',
        detail: `Playing ${res.engine?.voiceId} (${res.timings?.totalMs} ms · ${(decoded?.durationSec || 0).toFixed(1)}s audio)`,
        firstAudioLatencyMs: this.firstAudioLatencyMs,
      });
    } catch (err) {
      if (myGen !== this.generation) return;
      this.onError(`Modular pipeline error: ${err.message}`, { fatal: false });
      this.onDiagnostic('error', err.message);
    } finally {
      this.inFlight = false;
      if (myGen === this.generation && this.queue.length > 0 && this.state === 'live') {
        this._drainQueue();
      }
    }
  }

  async _scheduleWavPlayback(wavUint8, myGen) {
    await this.ensureAudioContext();
    if (this.ctx.state !== 'running') {
      this.onError(
        'Browser blocked audio playback (AudioContext suspended). Click inside Dars Room to enable sound.',
        { fatal: false }
      );
      return null;
    }

    const arrayBuf = wavUint8.buffer.slice(wavUint8.byteOffset, wavUint8.byteOffset + wavUint8.byteLength);
    const audioBuffer = await this.ctx.decodeAudioData(arrayBuf);
    if (myGen !== this.generation) return null;

    // Trim excessive leading/trailing dead silence & apply 10 ms cosine edge fades for smooth chunk transitions
    const rawCh = audioBuffer.getChannelData(0);
    const sr = audioBuffer.sampleRate;
    const silThresh = 0.0025;
    let trimStart = 0;
    let trimEnd = rawCh.length - 1;
    while (trimStart < trimEnd && Math.abs(rawCh[trimStart]) < silThresh) trimStart += 1;
    while (trimEnd > trimStart && Math.abs(rawCh[trimEnd]) < silThresh) trimEnd -= 1;
    const padSamples = Math.round(sr * 0.025);
    trimStart = Math.max(0, trimStart - padSamples);
    trimEnd = Math.min(rawCh.length - 1, trimEnd + padSamples);
    const trimmedLen = Math.max(1, trimEnd - trimStart + 1);
    const playBuffer = this.ctx.createBuffer(1, trimmedLen, sr);
    const ch = playBuffer.getChannelData(0);
    ch.set(rawCh.subarray(trimStart, trimEnd + 1));
    const fadeN = Math.min(Math.round(sr * 0.01), Math.floor(trimmedLen / 4));
    for (let i = 0; i < fadeN; i += 1) {
      const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fadeN)));
      ch[i] *= w;
      ch[trimmedLen - 1 - i] *= w;
    }

    const now = this.ctx.currentTime;
    const startAt = this.nextStartTime > now + 0.02 ? this.nextStartTime : now + INITIAL_LEAD_SEC;
    const src = this.ctx.createBufferSource();
    src.buffer = playBuffer;
    src.playbackRate.value = this.playbackRate;
    src.connect(this.gainNode);
    this.activeSources.add(src);

    let sq = 0;
    const stride = Math.max(1, Math.floor(ch.length / 4000));
    let cnt = 0;
    for (let i = 0; i < ch.length; i += stride) {
      sq += ch[i] * ch[i];
      cnt += 1;
    }
    const rms = cnt ? Math.sqrt(sq / cnt) : 0;

    this.totalDecodedSamples += playBuffer.length;
    const effectiveDur = playBuffer.duration / this.playbackRate;
    this.totalOutputSeconds += effectiveDur;

    if (!this.isPlaying) {
      this.isPlaying = true;
      this.onSpeakingChange(true);
      this.onPlaybackStarted(
        `Modular male voice playing (${this.voiceId}, ${effectiveDur.toFixed(1)}s, ${playBuffer.length.toLocaleString()} samples)`
      );
    }
    this.onMeter(rms);

    src.onended = () => {
      src.disconnect();
      this.activeSources.delete(src);
      if (this.activeSources.size === 0) {
        this.isPlaying = false;
        this.lastDestinationRms = 0;
        this.onMeter(0);
        this.onSpeakingChange(false);
        this.onPlaybackCompleted(`Modular audio finished (${this.totalOutputSeconds.toFixed(1)}s played)`);
      }
    };

    src.start(startAt);
    this.nextStartTime = startAt + effectiveDur;
    return { samples: playBuffer.length, durationSec: effectiveDur, rms };
  }

  flushPlayback() {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {}
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    if (this.isPlaying) {
      this.isPlaying = false;
      this.lastDestinationRms = 0;
      this.onMeter(0);
      this.onSpeakingChange(false);
    }
  }
}
