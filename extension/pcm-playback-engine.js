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
 * Gapless, strictly sequential PCM playback engine (synced with web studio).
 * Uses native hardware AudioContext sampleRate + post-gain AnalyserNode.
 */
export class PcmPlaybackEngine {
  constructor({ onSpeakingChange, onStats } = {}) {
    this.onSpeakingChange = onSpeakingChange || (() => {});
    this.onStats = onStats || (() => {});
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
  }

  async ensureRunning() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.timeDomainBuf = new Float32Array(this.analyser.fftSize);
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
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
      } catch {}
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
  }

  resetSessionMetrics() {
    this.totalChunksPlayed = 0;
    this.totalOutputBytes = 0;
    this.totalDecodedSamples = 0;
    this.totalOutputSeconds = 0;
    this.hasReceivedRealAudio = false;
    this.lastRms = 0;
  }

  flush() {
    this.epoch += 1;
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {}
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.lastRms = 0;
    this._setSpeaking(false);
  }

  async close() {
    this.flush();
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {}
      this.ctx = null;
      this.gainNode = null;
      this.analyser = null;
      this.timeDomainBuf = null;
    }
  }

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

    return { accepted: true, bytes: bytes.byteLength, samples: floatSamples.length, durationSec: effectiveDuration, rms };
  }

  getQueuedSeconds() {
    if (!this.ctx || this.nextStartTime <= 0) return 0;
    return Math.max(0, this.nextStartTime - this.ctx.currentTime);
  }

  _setSpeaking(nextState) {
    if (this.isSpeaking !== nextState) {
      this.isSpeaking = nextState;
      this.onSpeakingChange(nextState);
    }
  }
}
