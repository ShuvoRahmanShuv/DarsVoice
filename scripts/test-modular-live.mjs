/**
 * Real end-to-end verification of Mode B Modular Studio backend (`server/modular-service.mjs`).
 *
 * Decodes real classical Arabic audio (`public/demo/demo_arabic_tawheed.wav`, 10s excerpt)
 * to 16 kHz Int16 LE mono PCM via ffmpeg, runs genuine:
 *   Pass 1: Classical Arabic ASR ->
 *   Stage 2: Selective Islamic Knowledge Base Retrieval ->
 *   Pass 2: KB-Grounded Translation (EN & BN) ->
 *   Stage 3: Theological Safety Gate ->
 *   Stage 4: Verified Male-Only Open-Weight TTS (`kokoro_en_george` & `piper_bn_spk0`).
 *
 * Saves real playable WAV files into `test-artifacts/modular_live_en.wav` and `modular_live_bn.wav`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../server/config.mjs';
import { IslamicKBRetriever } from '../server/kb-retriever.mjs';
import { LocalTtsService } from '../server/local-tts-service.mjs';
import { computePcm16Rms, runModularChunkTranslation } from '../server/modular-service.mjs';

function wavRms(wavBuf) {
  if (wavBuf.byteLength <= 44) return 0;
  return computePcm16Rms(wavBuf.subarray(44));
}

async function main() {
  const config = loadConfig();
  if (!config.geminiApiKey) {
    console.error('ERROR: GEMINI_API_KEY missing in .env');
    process.exit(1);
  }

  const demoWav = path.join(config.rootDir, 'public', 'demo', 'demo_arabic_tawheed.wav');
  const pcm16k = execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-i', demoWav, '-ss', '6', '-t', '10', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
    { maxBuffer: 16 * 1024 * 1024 }
  );
  const inputRms = computePcm16Rms(pcm16k);
  console.log(`Decoded 10s real Arabic excerpt: ${pcm16k.length} bytes, RMS=${inputRms.toFixed(4)}`);

  const kbRetriever = new IslamicKBRetriever(path.join(config.rootDir, 'knowledge-base'));
  const ttsService = new LocalTtsService(config.rootDir);
  const outDir = path.join(config.rootDir, 'test-artifacts');
  fs.mkdirSync(outDir, { recursive: true });

  const cases = [
    { lang: 'en', voiceId: 'kokoro_en_george', outFile: 'modular_live_en.wav' },
    { lang: 'bn', voiceId: 'piper_bn_spk0', outFile: 'modular_live_bn.wav' },
  ];

  for (const c of cases) {
    console.log(`\n=== Mode B Modular Live: AR -> ${c.lang.toUpperCase()} (${c.voiceId}) ===`);
    const res = await runModularChunkTranslation({
      pcm16kBase64: pcm16k.toString('base64'),
      targetLanguage: c.lang,
      voiceId: c.voiceId,
      speed: 1.0,
      config,
      kbRetriever,
      ttsService,
    });
    if (res.skippedSilent || res.blocked || !res.audioBase64) {
      throw new Error(`Mode B ${c.lang} did not produce audio: skipped=${res.skippedSilent}, blocked=${res.blocked}, safety=${res.safety?.status}`);
    }
    const wavBuf = Buffer.from(res.audioBase64, 'base64');
    const outPath = path.join(outDir, c.outFile);
    fs.writeFileSync(outPath, wavBuf);
    const outRms = wavRms(wavBuf);

    console.log(`Backend:      ${res.engine.asrMtBackend}`);
    console.log(`Male TTS:     ${res.engine.ttsEngine}/${res.engine.voiceId} (${res.engine.license})`);
    console.log(`Arabic ASR:   ${res.arabic}`);
    console.log(`Translation:  ${res.translation}`);
    console.log(`Source Book:  ${res.sourceBook?.identified ? res.sourceBook.englishTitle : 'Not identified'}`);
    console.log(`KB Hits:      ${res.kbHits.length} (${res.kbHits.slice(0, 4).map((h) => h.id).join(', ')})`);
    console.log(`Safety Gate:  ${res.safety.status} (critical=${res.safety.criticalCount})`);
    console.log(`Audio Output: ${wavBuf.byteLength} bytes, RMS=${outRms.toFixed(4)} -> ${outPath}`);
    console.log(`Timings:      ASR=${res.timings.asrMs}ms, KB=${res.timings.kbMs}ms, MT=${res.timings.mtMs}ms, TTS=${res.timings.ttsMs}ms, TOTAL=${res.timings.totalMs}ms`);

    if (outRms < 0.01) {
      throw new Error(`Mode B ${c.lang} output audio is too quiet/silent (RMS=${outRms.toFixed(4)})`);
    }
  }

  console.log('\nMode B Modular Live verification PASSED for both EN and BN.');
}

main().catch((err) => {
  console.error('\nMode B Modular Live verification FAILED:', err.message);
  process.exit(1);
});
