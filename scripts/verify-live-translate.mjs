/**
 * Stage 1 End-to-End Live Verification Harness
 *
 * Streams a real Arabic lecture audio clip (WAV/MP3/M4A/OGG) through:
 *   ffmpeg (16 kHz Int16 LE mono PCM) ->
 *   POST /v1beta/auth_tokens (server-side ephemeral token) ->
 *   BidiGenerateContentConstrained WebSocket (gemini-4-live-translate) ->
 *   24 kHz translated spoken PCM saved as playable WAV files (English + Bengali).
 *
 * Usage:
 *   node scripts/verify-live-translate.mjs <path-to-arabic-audio-file> [en|bn|both]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../server/config.mjs';
import { mintEphemeralTranslateToken } from '../server/token-service.mjs';
import {
  base64ToBytes,
  bytesToBase64,
  computeRmsFromInt16,
  isLeadingZeroPcmChunk,
} from '../public/js/pcm-utils.js';

function writePcm16Wav(outPath, pcmBytes, sampleRate = 24000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([header, Buffer.from(pcmBytes)]));
}

function decodeToPcm16k(inputFile) {
  return execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inputFile,
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      's16le',
      'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 }
  );
}

async function runSingleLanguage({ config, pcm16kBuffer, targetLanguage, outDir }) {
  console.log(`\n=== Verifying Arabic -> ${targetLanguage.toUpperCase()} (${config.translateModel}) ===`);
  const minted = await mintEphemeralTranslateToken({
    apiKey: config.geminiApiKey,
    model: config.translateModel,
    targetLanguage,
    voiceId: 'auto',
    ttlMinutes: 15,
  });
  console.log(`Ephemeral token minted (expires ${minted.expireTime})`);

  const receivedChunks = [];
  const inputTranscripts = [];
  const outputTranscripts = [];
  let firstSpeechSentMs = null;
  let firstAudioMs = null;
  let hasRealAudio = false;
  let closeInfo = null;

  await new Promise((resolve, reject) => {
    const ws = new WebSocket(minted.wsUrl);
    let streamDone = false;

    const failTimer = setTimeout(() => {
      try {
        ws.close(1000, 'Timeout');
      } catch {
        // Ignore
      }
      reject(new Error(`Timed out waiting for translation completion (${targetLanguage})`));
    }, 120_000);

    ws.onopen = () => {
      ws.send(JSON.stringify({ setup: { model: minted.model } }));
    };

    ws.onmessage = async (event) => {
      const raw =
        typeof event.data === 'string'
          ? event.data
          : event.data instanceof Blob
            ? await event.data.text()
            : Buffer.from(event.data).toString('utf8');
      const msg = JSON.parse(raw);

      if (msg.setupComplete !== undefined) {
        console.log('WebSocket setupComplete received. Streaming 16 kHz Arabic PCM...');
        (async () => {
          const step = 3200; // 100 ms of 16 kHz Int16 mono PCM
          for (let offset = 0; offset < pcm16kBuffer.length; offset += step) {
            if (ws.readyState !== WebSocket.OPEN) break;
            const slice = pcm16kBuffer.subarray(offset, Math.min(offset + step, pcm16kBuffer.length));
            if (firstSpeechSentMs === null) firstSpeechSentMs = Date.now();
            ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    data: bytesToBase64(slice),
                    mimeType: 'audio/pcm;rate=16000',
                  },
                },
              })
            );
            await new Promise((r) => setTimeout(r, 100));
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
            streamDone = true;
            // Drain final translated voice chunks for 7 seconds then close cleanly
            setTimeout(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.close(1000, 'Verification complete');
              }
            }, 7000);
          }
        })().catch((err) => {
          clearTimeout(failTimer);
          reject(err);
        });
        return;
      }

      const sc = msg.serverContent;
      if (!sc) return;

      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.data) {
            const bytes = base64ToBytes(part.inlineData.data);
            if (!hasRealAudio && isLeadingZeroPcmChunk(bytes)) continue;
            hasRealAudio = true;
            if (firstAudioMs === null && firstSpeechSentMs !== null) {
              firstAudioMs = Date.now() - firstSpeechSentMs;
            }
            receivedChunks.push(Buffer.from(bytes));
          }
        }
      }

      if (sc.inputTranscription?.text) inputTranscripts.push(sc.inputTranscription.text);
      if (sc.outputTranscription?.text) outputTranscripts.push(sc.outputTranscription.text);
    };

    ws.onerror = (err) => {
      clearTimeout(failTimer);
      reject(new Error(`WebSocket error: ${err.message || 'unknown'}`));
    };

    ws.onclose = (event) => {
      clearTimeout(failTimer);
      closeInfo = { code: event.code, reason: event.reason };
      if (!streamDone && event.code !== 1000) {
        reject(new Error(`WebSocket closed prematurely (${event.code}: ${event.reason || 'no reason'})`));
        return;
      }
      resolve();
    };
  });

  const combinedPcm = Buffer.concat(receivedChunks);
  const int16Out = new Int16Array(
    combinedPcm.buffer,
    combinedPcm.byteOffset,
    Math.floor(combinedPcm.byteLength / 2)
  );
  const outputDurationSec = int16Out.length / 24000;
  const rms = computeRmsFromInt16(int16Out);

  const outWav = path.join(outDir, `translated_${targetLanguage}.wav`);
  if (combinedPcm.byteLength > 0) {
    writePcm16Wav(outWav, combinedPcm, 24000);
  }

  console.log(`Close status:       WS ${closeInfo?.code} (${closeInfo?.reason || 'ok'})`);
  console.log(`First-audio TTFA:   ${firstAudioMs !== null ? `${firstAudioMs} ms` : 'NONE'}`);
  console.log(`Output PCM bytes:   ${combinedPcm.byteLength} (${outputDurationSec.toFixed(2)} s @ 24 kHz)`);
  console.log(`Output speech RMS:  ${rms.toFixed(4)}`);
  console.log(`Input transcript:   ${inputTranscripts.join(' ').trim() || '(none)'}`);
  console.log(`Output transcript:  ${outputTranscripts.join(' ').trim() || '(none)'}`);
  if (combinedPcm.byteLength > 0) {
    console.log(`Saved playable WAV: ${outWav}`);
  }

  if (combinedPcm.byteLength < 4800 || rms < 0.005) {
    throw new Error(
      `Verification failed for ${targetLanguage}: insufficient spoken audio returned (${combinedPcm.byteLength} bytes, RMS=${rms.toFixed(4)}).`
    );
  }
}

async function main() {
  const inputFile = process.argv[2];
  const mode = (process.argv[3] || 'both').toLowerCase();

  if (!inputFile || !fs.existsSync(inputFile)) {
    console.error('Usage: node scripts/verify-live-translate.mjs <arabic-audio-file> [en|bn|both]');
    process.exit(1);
  }

  const config = loadConfig();
  if (!config.geminiApiKey) {
    console.error('ERROR: GEMINI_API_KEY is not set in environment or .env.');
    console.error('Add a Free Tier key from https://aistudio.google.com/apikey to .env and re-run.');
    process.exit(1);
  }

  console.log(`Decoding ${inputFile} to 16 kHz mono 16-bit LE PCM via ffmpeg...`);
  const pcm16k = decodeToPcm16k(inputFile);
  console.log(`Decoded ${(pcm16k.length / (16000 * 2)).toFixed(2)} s of Arabic audio (${pcm16k.length} bytes).`);

  const outDir = path.join(config.rootDir, 'test-artifacts');
  const targets = mode === 'both' ? ['en', 'bn'] : [mode];

  for (const lang of targets) {
    await runSingleLanguage({ config, pcm16kBuffer: pcm16k, targetLanguage: lang, outDir });
  }

  console.log('\nLive Stage 1 verification PASSED with real spoken audio output.');
}

main().catch((err) => {
  console.error('\nLive verification FAILED:', err.message);
  process.exit(1);
});
