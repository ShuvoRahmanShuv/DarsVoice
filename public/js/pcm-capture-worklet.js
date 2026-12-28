/**
 * AudioWorkletProcessor that captures arbitrary sample-rate tab/file audio,
 * mixes to mono, anti-alias resamples continuously to 16 kHz Int16 LE PCM,
 * and emits exact 100 ms frames (1,600 samples = 3,200 bytes) with RMS metering.
 */

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 1600; // 100 ms @ 16 kHz

class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.outChunk = new Int16Array(CHUNK_SAMPLES);
    this.outIndex = 0;
    this.accSum = 0;
    this.accCount = 0;
    this.phase = 0;
    this.chunkEnergySq = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    if (!ch0 || ch0.length === 0) return true;

    const frames = ch0.length;

    if (Math.abs(this.ratio - 1) < 1e-6) {
      for (let i = 0; i < frames; i++) {
        const mono = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
        this._pushSample(mono);
      }
      return true;
    }

    for (let i = 0; i < frames; i++) {
      const mono = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
      this.accSum += mono;
      this.accCount += 1;
      this.phase += 1;

      while (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const avg = this.accCount > 0 ? this.accSum / this.accCount : mono;
        this._pushSample(avg);
        this.accSum = 0;
        this.accCount = 0;
      }
    }

    return true;
  }

  _pushSample(sample) {
    const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    this.outChunk[this.outIndex++] = int16;
    this.chunkEnergySq += clamped * clamped;

    if (this.outIndex >= CHUNK_SAMPLES) {
      const rms = Math.sqrt(this.chunkEnergySq / CHUNK_SAMPLES);
      const bufferToTransfer = this.outChunk.buffer;
      this.port.postMessage({ pcmBuffer: bufferToTransfer, rms }, [bufferToTransfer]);
      this.outChunk = new Int16Array(CHUNK_SAMPLES);
      this.outIndex = 0;
      this.chunkEnergySq = 0;
    }
  }
}

registerProcessor('pcm16k-capture-processor', Pcm16kCaptureProcessor);
