import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.mjs';
import { synthesizeGeminiStudioMaleWav } from '../server/modular-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'test-artifacts', 'production_qa', 'voice_compare');
fs.mkdirSync(outDir, { recursive: true });

const cfg = loadConfig();
const enText =
  'In Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqidah, and the Sunnah of the Prophet, following the methodology of the Salaf.';
const bnText =
  'কিতাবুত তাওহীদে শাইখ আব্দুর রাজ্জাক আল-বদর তাওহীদ, শিরক, আকীদাহ এবং নবী সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের সুন্নাহ ও সালাফে সালিহীনের মানহাজ ব্যাখ্যা করেছেন।';

const jobs = [
  ['Charon', enText, 'gemini_charon_en.wav'],
  ['Orus', enText, 'gemini_orus_en.wav'],
  ['Charon', bnText, 'gemini_charon_bn.wav'],
  ['Orus', bnText, 'gemini_orus_bn.wav'],
];

for (const [voiceName, text, fn] of jobs) {
  const t0 = Date.now();
  const r = await synthesizeGeminiStudioMaleWav({ apiKey: cfg.geminiApiKey, text, voiceName });
  const dst = path.join(outDir, fn);
  fs.writeFileSync(dst, r.wavBuffer);
  console.log(`${fn}: ${r.wavBuffer.length} bytes (${Date.now() - t0} ms)`);
}

for (const [src, dst] of [
  ['public/demo/voices/kokoro_en_george.wav', 'kokoro_george_en.wav'],
  ['public/demo/voices/libra_bn_omar.wav', 'libra_omar_bn.wav'],
  ['public/demo/voices/piper_bn_spk0.wav', 'piper_bn_spk0.wav'],
]) {
  const from = path.join(rootDir, src);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(outDir, dst));
    console.log(`Copied ${dst}: ${fs.statSync(from).size} bytes`);
  }
}
