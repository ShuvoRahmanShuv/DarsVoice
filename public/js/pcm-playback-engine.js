import {
  OUTPUT_SAMPLE_RATE,
  base64ToBytes,
  computeRmsFromFloat32,
  isLeadingZeroPcmChunk,
  pcm16LeBytesToFloat32,
} from './pcm-utils.js';

const INITIAL_JITTER_LEAD_SEC = 0.08;
const MAX_QUEUE_LAG_SEC = 4.5;

/**
 * Gapless, strictly sequential PCM playback engine.
 * - Uses native hardware AudioContext sampleRate so browsers never fail
 *   with NotSupportedError / resampling artifacts on 44.1/48 kHz devices.
 * - Routes: BufferSource -> GainNode -> AnalyserNode -> AudioContext.destination
 *   so meters and Diagnostics report TRUE post-gain audible destination RMS.
 */
export class PcmPlaybackEngine {
  constructor({
    onSpeakingChange,
    onStats,
    onPlaybackStarted,
    onPlaybackCompleted,
    onContextState,
  } = {}) {
    this.onSpeakingChange = onSpeakingChange || (() => {});
    this.onStats = onStats || (() => {});
    this.onPlaybackStarted = onPlaybackStarted || (() => {});
    this.onPlaybackCompleted = onPlaybackCompleted || (() => {});
    this.onContextState = onContextState || (() => {});

    this.ctx = null;
    this.gainNode = null;
    this.analyser = null;
    this.timeDomainBuf = null;
    this.volume = 1.0;
    this.muted = false;
    this.playbackRate = 1.0;
    this.paused = false;
    this.nextStartTime = 0;
    this.activeSources = new Set();
    this.epoch = 0;
    this.isSpeaking = false;

    this.totalChunksPlayed = 0;
    this.totalOutputBytes = 0;
    this.totalDecodedSamples = 0;
    this.totalOutputSeconds = 0;
    this.hasReceivedRealAudio = false;
    this.lastRms = 0;
    this.lastDestinationRms = 0;
    this.peakDestinationRms = 0;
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
      this.ctx.onstatechange = () => this.onContextState(this.ctx?.state || 'closed');
    }
  }

  /**
   * Synchronously creates and calls resume() on AudioContext inside a user click
   * gesture so subsequent getDisplayMedia() calls never lose transient user activation.
   */
  unlockSync() {
    try {
      this._initGraphSync();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.onContextState(this.ctx.state);
      return this.ctx.state;
    } catch {
      return 'error';
    }
  }

  async ensureRunning() {
    this._initGraphSync();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.onContextState(this.ctx.state);
    return this.ctx.state;
  }

  setVolume(value) {
    const clamped = Math.max(0, Math.min(1, Number(value) || 0));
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
    for (const src of this.activeSources) {
      try {
        src.playbackRate.value = clamped;
      } catch {
        // Ignore stopped source
      }
    }
  }

  async setPaused(paused) {
    this.paused = Boolean(paused);
    if (!this.ctx) return;
    if (this.paused && this.ctx.state === 'running') {
      await this.ctx.suspend();
    } else if (!this.paused && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.onContextState(this.ctx.state);
  }

  resetSessionMetrics() {
    this.totalChunksPlayed = 0;
    this.totalOutputBytes = 0;
    this.totalDecodedSamples = 0;
    this.totalOutputSeconds = 0;
    this.hasReceivedRealAudio = false;
    this.lastRms = 0;
    this.lastDestinationRms = 0;
    this.peakDestinationRms = 0;
  }

  getOutputDestinationRms() {
    if (!this.analyser || !this.timeDomainBuf || !this.isSpeaking) return 0;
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
    if (!this.analyser || !targetArray || !this.isSpeaking) return false;
    this.analyser.getByteFrequencyData(targetArray);
    return true;
  }

  /**
   * Immediately stops all active & scheduled translated voice chunks
   * so no ghost or overlapping speech can ever play after stop/interruption.
   */
  flush() {
    this.epoch += 1;
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {
        // Source already stopped
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.lastRms = 0;
    this.lastDestinationRms = 0;
    this._setSpeaking(false);
  }

  async close() {
    this.flush();
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        // Ignore already-closed context
      }
      this.ctx = null;
      this.gainNode = null;
      this.analyser = null;
      this.timeDomainBuf = null;
    }
  }

  /**
   * Enqueues one 24 kHz (or declared sampleRate) 16-bit LE mono PCM base64 chunk strictly sequentially.
   */
  enqueueBase64Pcm(base64Data, sampleRate = OUTPUT_SAMPLE_RATE) {
    if (!this.ctx || !this.gainNode) {
      return { accepted: false, bytes: 0, samples: 0, durationSec: 0, rms: 0 };
    }

    const bytes = base64ToBytes(base64Data);
    if (!this.hasReceivedRealAudio && isLeadingZeroPcmChunk(bytes)) {
      return { accepted: false, bytes: 0, samples: 0, durationSec: 0, rms: 0 };
    }

    const floatSamples = pcm16LeBytesToFloat32(bytes);
    if (floatSamples.length === 0) {
      return { accepted: false, bytes: 0, samples: 0, durationSec: 0, rms: 0 };
    }

    this.hasReceivedRealAudio = true;
    this.totalOutputBytes += bytes.byteLength;
    this.totalDecodedSamples += floatSamples.length;
    const rms = computeRmsFromFloat32(floatSamples);
    this.lastRms = rms;

    if (this.ctx.state === 'suspended' && !this.paused) {
      this.ctx.resume().catch(() => {});
      this.onContextState(this.ctx.state);
    }

    const now = this.ctx.currentTime;
    const startingAfterSilence = this.nextStartTime <= now + 0.01;
    if (startingAfterSilence && floatSamples.length > 16) {
      const fadeSamples = Math.min(Math.round(sampleRate * 0.008), Math.floor(floatSamples.length / 4));
      for (let i = 0; i < fadeSamples; i += 1) {
        const w = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
        floatSamples[i] *= w;
      }
    }

    const buffer = this.ctx.createBuffer(1, floatSamples.length, sampleRate);
    buffer.getChannelData(0).set(floatSamples);

    if (this.nextStartTime > now + MAX_QUEUE_LAG_SEC) {
      this.flush();
    }

    const scheduleAt =
      this.nextStartTime > now + 0.01 ? this.nextStartTime : now + INITIAL_JITTER_LEAD_SEC;
    const chunkEpoch = this.epoch;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = this.playbackRate;
    source.connect(this.gainNode);
    this.activeSources.add(source);

    source.onended = () => {
      source.disconnect();
      this.activeSources.delete(source);
      if (chunkEpoch === this.epoch && this.activeSources.size === 0) {
        this._setSpeaking(false);
      }
    };

    const effectiveDuration = buffer.duration / this.playbackRate;
    source.start(scheduleAt);
    this.nextStartTime = scheduleAt + effectiveDuration;
    this.totalChunksPlayed += 1;
    this.totalOutputSeconds += effectiveDuration;
    this._setSpeaking(true);

    const queuedSeconds = Math.max(0, this.nextStartTime - now);
    const syncState = queuedSeconds > 3.2 ? 'Catching Up' : queuedSeconds > 0.05 ? 'Synced' : 'Buffering';
    this.onStats({
      queuedSeconds,
      syncState,
      totalChunksPlayed: this.totalChunksPlayed,
      totalOutputSeconds: this.totalOutputSeconds,
      totalDecodedSamples: this.totalDecodedSamples,
      rms,
    });

    return {
      accepted: true,
      bytes: bytes.byteLength,
      samples: floatSamples.length,
      durationSec: effectiveDuration,
      rms,
    };
  }

  getQueuedSeconds() {
    if (!this.ctx || this.nextStartTime <= 0) return 0;
    return Math.max(0, this.nextStartTime - this.ctx.currentTime);
  }

  _setSpeaking(nextState) {
    if (this.isSpeaking !== nextState) {
      this.isSpeaking = nextState;
      this.onSpeakingChange(nextState);
      if (nextState) {
        this.onPlaybackStarted(
          `Audio playback active (${this.totalOutputBytes} B, ${this.totalDecodedSamples.toLocaleString()} samples)`
        );
      } else {
        this.onPlaybackCompleted(
          `Playback queue drained (${this.totalOutputSeconds.toFixed(1)}s played)`
        );
      }
    }
  }
}
