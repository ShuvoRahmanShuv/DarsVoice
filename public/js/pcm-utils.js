/**
 * Pure PCM audio utilities shared between browser audio pipeline and Node.js tests.
 * Input format required by Gemini 4 Live Translate: 16 kHz, 16-bit signed LE mono PCM.
 * Output format produced by Gemini 4 Live Translate: 24 kHz, 16-bit signed LE mono PCM.
 */

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const INPUT_CHUNK_MS = 100;
export const INPUT_CHUNK_SAMPLES = (INPUT_SAMPLE_RATE * INPUT_CHUNK_MS) / 1000; // 1600 samples = 3200 bytes

/**
 * Clamp and convert Float32 [-1, 1] to Int16 signed PCM.
 */
export function floatSampleToInt16(sample) {
  if (!Number.isFinite(sample)) return 0;
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
}

/**
 * Downsample mono Float32 PCM from inputSampleRate to targetSampleRate (default 16 kHz)
 * using box-averaged anti-aliasing + linear interpolation, returning Int16Array.
 */
export function downsampleFloat32ToInt16(input, inputSampleRate, targetSampleRate = INPUT_SAMPLE_RATE) {
  if (!input || input.length === 0) return new Int16Array(0);
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    throw new Error(`Invalid inputSampleRate: ${inputSampleRate}`);
  }
  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = floatSampleToInt16(input[i]);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outputLength);

  if (ratio > 1) {
    // Average across each source window to prevent high-frequency aliasing
    for (let i = 0; i < outputLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
      }
      out[i] = floatSampleToInt16(sum / (end - start));
    }
  } else {
    // Linear interpolation for upsampling (e.g. 8 kHz -> 16 kHz)
    for (let i = 0; i < outputLength; i++) {
      const srcPos = i * ratio;
      const idx = Math.floor(srcPos);
      const frac = srcPos - idx;
      const s0 = input[idx] ?? 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
      out[i] = floatSampleToInt16(s0 + (s1 - s0) * frac);
    }
  }

  return out;
}

/**
 * Safely decode little-endian 16-bit signed PCM bytes to Float32Array [-1, 1].
 */
export function pcm16LeBytesToFloat32(bytes) {
  if (!bytes || bytes.byteLength < 2) return new Float32Array(0);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Official Gemini Live API best practice:
 * Discard empty or <= 4-byte all-zero leading 24 kHz PCM chunks before playback or TTFA logging.
 */
export function isLeadingZeroPcmChunk(bytes) {
  if (!bytes || bytes.byteLength === 0) return true;
  if (bytes.byteLength > 4) return false;
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/**
 * Compute normalized RMS amplitude [0..1] for speech/silence metering.
 */
export function computeRmsFromInt16(int16) {
  if (!int16 || int16.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < int16.length; i++) {
    const v = int16[i] / 32768;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / int16.length);
}

export function computeRmsFromFloat32(float32) {
  if (!float32 || float32.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < float32.length; i++) {
    const v = float32[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / float32.length);
}

/**
 * Chunk-safe Uint8Array -> Base64 encoder (browser & Node compatible).
 */
export function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined' && typeof globalThis.btoa !== 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Base64 -> Uint8Array decoder (browser & Node compatible).
 */
export function base64ToBytes(b64) {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof globalThis.atob !== 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
