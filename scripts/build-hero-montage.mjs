/**
 * DarsVoice v2.6.2 — Automated Authorized Scholar Video Acquisition & Seamless Montage Builder.
 *
 * Acquires ONLY verifiably authorized downloadable sources:
 *   1. IslamHouse.com Open Educational Reuse Policy (direct d1.islamhouse.com MP4s)
 *   2. @twjehDM (Al-Masjid al-Haram Digital Guidance) official creator-uploaded Telegram MP4s
 *      cross-verified with matching YouTube Creative Commons Attribution (CC BY) listings.
 *
 * ZERO YouTube download-restriction bypasses, ZERO yt-dlp, ZERO unverified scrapes.
 * Raw source files live strictly in %TEMP%/dv-scholar-sources/ (never inside the Git repo).
 *
 * Modes:
 *   node scripts/build-hero-montage.mjs --phase=acquire   Download sources, extract 2.40s clips, build 15-panel PNG contact sheet
 *   node scripts/build-hero-montage.mjs --phase=compare-fawzan  Extract both al-Fawzan IslamHouse candidates for side-by-side inspection
 *   node scripts/build-hero-montage.mjs --phase=render    Assemble public/media/hero-scholars-montage.mp4 + 10-panel & seam PNG sheets + QA probes
 *   node scripts/build-hero-montage.mjs --phase=all       Run acquire + render end-to-end
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const TEMP_DIR = path.join(os.tmpdir(), 'dv-scholar-sources');
const CLIPS_DIR = path.join(TEMP_DIR, 'clips');
const QA_DIR = path.join(
  'C:\\Users\\HP\\.gemini\\antigravity\\brain\\bac8f643-5466-4268-99bf-b31bf52c823d\\scratch\\v262-qa'
);
const OUTPUT_MP4 = path.join(ROOT, 'public', 'media', 'hero-scholars-montage.mp4');

const CLIP_DUR_SEC = 2.4;
const XFADE_SEC = 0.4;
const SLOT_DUR_SEC = CLIP_DUR_SEC - XFADE_SEC; // 2.00s per scholar -> 5 * 2.00s = 10.00s seamless loop
const TARGET_W = 1280;
const TARGET_H = 720;
const TARGET_FPS = 30;

// Verified authorized acquisition config (visually verified via contact-sheet QC)
const SCHOLAR_SOURCES = [
  {
    id: 'salih-al-fawzan',
    displayName: 'Shaykh Dr. Salih al-Fawzan',
    kind: 'islamhouse',
    url: 'https://d1.islamhouse.com/data/ar/ih_videos/mp4/chain/majales_alhajj/ar-01-majalis-alhajj45424.mp4',
    sourceFile: 'fawzan_majales_2838971.mp4',
    sliceStartSec: 30,
    sliceDurSec: 16,
    extractStartSec: 9.2, // = t=39.2s..41.6s in source (live speaking on-camera; host cutaway starts at t=44s; 824754.mp4 rejected as frozen stills!)
    // Native 640x360 16:9 bt709: tight close-up crop excluding lower Arabic bar & top-right crest
    vfCrop: 'crop=496:279:72:8',
    cinemaPortrait: false,
    unsharp: 'unsharp=5:5:0.45:5:5:0.0',
    eq: 'eq=contrast=1.06:brightness=0.01:saturation=1.05',
  },
  {
    id: 'abd-al-razzaq-al-badr',
    displayName: 'Shaykh Prof. Dr. Abd al-Razzaq al-Badr',
    kind: 'telegram-ccby',
    telegramEmbedUrl: 'https://t.me/twjehDM/16249?embed=1&single=1',
    ytCcByUrl: 'https://www.youtube.com/shorts/UV8eM4afFTs',
    sourceFile: 'albadr_twjehdm_16249.mp4',
    extractStartSec: 8.0, // = t=8.0s..10.4s in source
    // 720x1280 vertical: clean portrait band y=135..785 (zero lower title banner), cinema 16:9 blend
    vfCrop: 'crop=720:650:0:135',
    cinemaPortrait: true,
    unsharp: 'unsharp=5:5:0.35:5:5:0.0',
    eq: 'eq=contrast=1.04:brightness=0.00:saturation=1.02',
  },
  {
    id: 'salih-al-usaymi',
    displayName: 'Shaykh Dr. Salih al-Usaymi',
    kind: 'islamhouse',
    url: 'https://d1.islamhouse.com/data/ar/ih_videos/mp4/single/ar_sharh_Almufasr_Men_AlQuran_Muyaser.mp4',
    sourceFile: 'usaymi_2829634_slice.mp4',
    sliceStartSec: 115,
    sliceDurSec: 18,
    extractStartSec: 5.0, // = t=120.0s..122.4s in source
    // Native 1280x720 16:9 HD: crisp close-up punch-in matching scale of the other 4 scholars
    vfCrop: 'crop=720:405:270:10',
    cinemaPortrait: false,
    unsharp: 'unsharp=5:5:0.3:5:5:0.0',
    eq: 'eq=contrast=1.05:brightness=0.02:saturation=1.03',
  },
  {
    id: 'hasan-bukhari',
    displayName: 'Shaykh Prof. Dr. Hasan Bukhari',
    kind: 'telegram-ccby',
    telegramEmbedUrl: 'https://t.me/twjehDM/16361?embed=1&single=1',
    ytCcByUrl: 'https://www.youtube.com/shorts/6ZR4rtzDe1c',
    sourceFile: 'bukhari_twjehdm_16361.mp4',
    extractStartSec: 7.8, // = t=7.8s..10.2s — strictly clean speaking window (zero calligraphy, before t=11.0s transition)
    vfCrop: 'crop=720:650:0:135',
    cinemaPortrait: true,
    unsharp: 'unsharp=5:5:0.35:5:5:0.0',
    eq: 'eq=contrast=1.04:brightness=0.00:saturation=1.03',
  },
  {
    id: 'abd-al-rahman-al-sudais',
    displayName: 'Shaykh Prof. Dr. Abd al-Rahman al-Sudais',
    kind: 'telegram-ccby',
    telegramEmbedUrl: 'https://t.me/twjehDM/16339?embed=1&single=1',
    ytCcByUrl: 'https://www.youtube.com/shorts/n_-jvhJhh8c',
    sourceFile: 'sudais_twjehdm_16339.mp4',
    extractStartSec: 9.0, // = t=9.0s..11.4s in source
    vfCrop: 'crop=720:660:0:155',
    cinemaPortrait: true,
    unsharp: 'unsharp=5:5:0.35:5:5:0.0',
    eq: 'eq=contrast=1.04:brightness=0.00:saturation=1.02',
  },
];

function ensureDirs() {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(QA_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUTPUT_MP4), { recursive: true });
}

function runBin(bin, args, { allowFail = false } = {}) {
  const res = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`${bin} exited ${res.status}:\n${(res.stderr || res.stdout || '').slice(-1500)}`);
  }
  return res;
}

function probeFile(filePath) {
  const res = runBin('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height,sample_aspect_ratio,r_frame_rate,pix_fmt,color_range,color_space,color_primaries,color_transfer,duration',
    '-show_entries', 'format=duration,size,bit_rate',
    '-of', 'json',
    filePath,
  ]);
  return JSON.parse(res.stdout);
}

async function resolveTelegramVideoUrl(embedUrl) {
  const res = await fetch(embedUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) throw new Error(`Telegram embed HTTP ${res.status} for ${embedUrl}`);
  const html = await res.text();
  const decoded = html.replace(/&amp;/g, '&');
  const m = decoded.match(/<video[^>]+src="([^"]+)"/i) || decoded.match(/<source[^>]+src="([^"]+)"/i);
  if (!m) throw new Error(`No direct <video src> found on ${embedUrl}`);
  const url = m[1].startsWith('//') ? `https:${m[1]}` : m[1];
  return url;
}

async function downloadFile(url, outPath) {
  console.log(`Downloading ${url} -> ${path.basename(outPath)}`);
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) throw new Error(`Download HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outPath, buf);
  console.log(`  Saved ${(buf.length / (1024 * 1024)).toFixed(2)} MB`);
}

function downloadRangeSlice(url, startSec, durSec, outPath) {
  console.log(`Range-slicing ${url} [${startSec}s + ${durSec}s] -> ${path.basename(outPath)}`);
  runBin('ffmpeg', [
    '-y',
    '-hide_banner', '-loglevel', 'warning',
    '-ss', String(startSec),
    '-t', String(durSec),
    '-i', url,
    '-c:v', 'copy',
    '-an',
    outPath,
  ]);
  const sz = fs.statSync(outPath).size;
  console.log(`  Saved slice ${(sz / (1024 * 1024)).toFixed(2)} MB`);
}

async function compareFawzanCandidates() {
  ensureDirs();
  const candA = path.join(TEMP_DIR, 'fawzan_majales_2838971.mp4');
  const candB = path.join(TEMP_DIR, 'fawzan_824754_slice.mp4');
  if (!fs.existsSync(candA)) {
    downloadRangeSlice(
      'https://d1.islamhouse.com/data/ar/ih_videos/mp4/chain/majales_alhajj/ar-01-majalis-alhajj45424.mp4',
      30,
      16,
      candA
    );
  }
  if (!fs.existsSync(candB)) {
    downloadRangeSlice('https://d1.islamhouse.com/data/es/ih_videos/mp4/single/824754.mp4', 85, 18, candB);
  }
  const fA = probeFile(candA);
  const fB = probeFile(candB);
  console.log('Candidate A (2838971 majales_alhajj):', JSON.stringify(fA.streams[0]));
  console.log('Candidate B (824754 La Aquidah-1):', JSON.stringify(fB.streams[0]));

  const sheetOut = path.join(QA_DIR, 'fawzan_compare.png');
  // 2 rows x 3 cols: A at 2s,5s,8s; B at 2s,5s,8s (uncropped raw source framing to pick crop & winner)
  const frames = [];
  for (const [label, fp] of [['a', candA], ['b', candB]]) {
    for (const ts of [2, 5, 8]) {
      const p = path.join(TEMP_DIR, `fawzan_${label}_${ts}.png`);
      runBin('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', String(ts), '-i', fp, '-frames:v', '1',
        '-vf', 'scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:color=#111111',
        p,
      ]);
      frames.push(p);
    }
  }
  runBin('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...frames.flatMap((f) => ['-i', f]),
    '-filter_complex',
    '[0:v][1:v][2:v]hstack=inputs=3[r0];[3:v][4:v][5:v]hstack=inputs=3[r1];[r0][r1]vstack=inputs=2',
    sheetOut,
  ]);
  console.log(`Wrote ${sheetOut}`);
}

async function acquireSourcesAndClips() {
  ensureDirs();
  const forceReextract = process.argv.includes('--reextract');

  for (const s of SCHOLAR_SOURCES) {
    const srcPath = path.join(TEMP_DIR, s.sourceFile);
    if (!fs.existsSync(srcPath) || fs.statSync(srcPath).size < 50_000) {
      if (s.kind === 'islamhouse') {
        downloadRangeSlice(s.url, s.sliceStartSec, s.sliceDurSec, srcPath);
      } else if (s.kind === 'telegram-ccby') {
        const directUrl = await resolveTelegramVideoUrl(s.telegramEmbedUrl);
        console.log(`Resolved ${s.id} direct creator MP4 from ${s.telegramEmbedUrl}`);
        await downloadFile(directUrl, srcPath);
      }
    } else {
      console.log(`Using cached source ${s.sourceFile}`);
    }

    const srcProbe = probeFile(srcPath);
    const vStream = srcProbe.streams.find((st) => st.codec_type === 'video');
    console.log(
      `  [${s.id}] source ${vStream.width}x${vStream.height} ${vStream.r_frame_rate} ${vStream.pix_fmt} dur=${Number(srcProbe.format.duration).toFixed(2)}s`
    );

    const clipPath = path.join(CLIPS_DIR, `${s.id}.mp4`);
    if (forceReextract || !fs.existsSync(clipPath)) {
      const commonPost = [s.unsharp, s.eq, `fps=${TARGET_FPS}`, 'setsar=1', 'format=yuv420p'].filter(Boolean).join(',');
      if (s.cinemaPortrait) {
        // Place full head-to-mic portrait centered in 1280x720 over darkened blurred studio backdrop with soft side feathering
        const fgGraph = [
          `[0:v]${s.vfCrop},split[rawbg][rawfg]`,
          `[rawbg]scale=${TARGET_W}:${TARGET_H}:force_original_aspect_ratio=increase,crop=${TARGET_W}:${TARGET_H},gblur=sigma=32:steps=2,eq=brightness=-0.14:saturation=0.78[bg]`,
          `[rawfg]scale=-2:${TARGET_H}:flags=lanczos,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*min(1,min(X,W-1-X)/48)'[fg]`,
          `[bg][fg]overlay=(W-w)/2:0:format=auto,${commonPost}`,
        ].join(';');
        runBin('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'warning',
          '-ss', String(s.extractStartSec),
          '-i', srcPath,
          '-t', String(CLIP_DUR_SEC),
          '-filter_complex', fgGraph,
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '16',
          '-pix_fmt', 'yuv420p',
          '-color_range', 'tv',
          '-colorspace', 'bt709',
          '-color_primaries', 'bt709',
          '-color_trc', 'bt709',
          '-r', String(TARGET_FPS),
          '-an',
          clipPath,
        ]);
      } else {
        const filters = [];
        if (s.vfCrop) filters.push(s.vfCrop);
        filters.push(`scale=${TARGET_W}:${TARGET_H}:flags=lanczos`);
        if (s.unsharp) filters.push(s.unsharp);
        if (s.eq) filters.push(s.eq);
        filters.push(`fps=${TARGET_FPS}`);
        filters.push('setsar=1');
        filters.push('format=yuv420p');

        runBin('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'warning',
          '-ss', String(s.extractStartSec),
          '-i', srcPath,
          '-t', String(CLIP_DUR_SEC),
          '-vf', filters.join(','),
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '16',
          '-pix_fmt', 'yuv420p',
          '-color_range', 'tv',
          '-colorspace', 'bt709',
          '-color_primaries', 'bt709',
          '-color_trc', 'bt709',
          '-r', String(TARGET_FPS),
          '-an',
          clipPath,
        ]);
      }
      console.log(`  Extracted clip ${path.basename(clipPath)} (${(fs.statSync(clipPath).size / 1024).toFixed(0)} KB)`);
    }
  }

  // Generate 15-panel start/mid/end verification sheet (5 rows x 3 cols: 0.2s, 1.2s, 2.2s)
  const framePaths = [];
  for (const s of SCHOLAR_SOURCES) {
    const clipPath = path.join(CLIPS_DIR, `${s.id}.mp4`);
    for (const ts of [0.2, 1.2, 2.2]) {
      const fp = path.join(TEMP_DIR, `qc_${s.id}_${ts.toFixed(1)}.png`);
      runBin('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', String(ts),
        '-i', clipPath,
        '-frames:v', '1',
        '-vf', 'scale=480:270',
        fp,
      ]);
      framePaths.push(fp);
    }
  }

  const sheetPath = path.join(QA_DIR, 'acquired_clips_sheet.png');
  const rowFilters = [];
  for (let r = 0; r < SCHOLAR_SOURCES.length; r += 1) {
    const i0 = r * 3;
    rowFilters.push(`[${i0}:v][${i0 + 1}:v][${i0 + 2}:v]hstack=inputs=3[row${r}]`);
  }
  const rowLabels = SCHOLAR_SOURCES.map((_, r) => `[row${r}]`).join('');
  runBin('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...framePaths.flatMap((f) => ['-i', f]),
    '-filter_complex',
    `${rowFilters.join(';')};${rowLabels}vstack=inputs=${SCHOLAR_SOURCES.length}`,
    sheetPath,
  ]);
  console.log(`Wrote 15-panel verification sheet: ${sheetPath}`);
}

function renderMontage() {
  ensureDirs();
  const clipFiles = SCHOLAR_SOURCES.map((s) => path.join(CLIPS_DIR, `${s.id}.mp4`));
  for (const fp of clipFiles) {
    if (!fs.existsSync(fp)) throw new Error(`Missing extracted clip: ${fp}`);
  }

  // Seamless wraparound xfade graph:
  //   c0 split -> c0a (full 2.40s) + c0_wrap (first 0.40s)
  //   Chain xfades at 2.00, 4.00, 6.00, 8.00, 10.00 (total 10.40s)
  //   Trim [0.40, 10.40] so t=0.00 starts cleanly on c0[0.40] and t=9.60..10.00 dissolves into c0[0.00..0.40]!
  const filterParts = [
    `[0:v]setpts=PTS-STARTPTS,fps=${TARGET_FPS},split[c0a][c0b]`,
    `[c0b]trim=start=0:end=${XFADE_SEC.toFixed(2)},setpts=PTS-STARTPTS[c0w]`,
  ];
  for (let i = 1; i < clipFiles.length; i += 1) {
    filterParts.push(`[${i}:v]setpts=PTS-STARTPTS,fps=${TARGET_FPS}[c${i}]`);
  }

  let prev = 'c0a';
  for (let i = 1; i < clipFiles.length; i += 1) {
    const out = `x${i}`;
    const offset = (i * SLOT_DUR_SEC).toFixed(2);
    filterParts.push(
      `[${prev}][c${i}]xfade=transition=fade:duration=${XFADE_SEC.toFixed(2)}:offset=${offset}[${out}]`
    );
    prev = out;
  }
  const wrapOffset = (clipFiles.length * SLOT_DUR_SEC).toFixed(2); // 10.00
  const totalOut = (clipFiles.length * SLOT_DUR_SEC + XFADE_SEC).toFixed(2); // 10.40
  filterParts.push(
    `[${prev}][c0w]xfade=transition=fade:duration=${XFADE_SEC.toFixed(2)}:offset=${wrapOffset}[xwrap]`,
    `[xwrap]trim=start=${XFADE_SEC.toFixed(2)}:end=${totalOut},setpts=PTS-STARTPTS,format=yuv420p[outv]`
  );

  const crf = process.env.MONTAGE_CRF || '21';
  runBin('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning',
    ...clipFiles.flatMap((f) => ['-i', f]),
    '-filter_complex', filterParts.join(';'),
    '-map', '[outv]',
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-level:v', '4.0',
    '-preset', 'slow',
    '-crf', crf,
    '-pix_fmt', 'yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    '-r', String(TARGET_FPS),
    '-g', '30',
    '-keyint_min', '30',
    '-sc_threshold', '0',
    '-movflags', '+faststart',
    '-an',
    OUTPUT_MP4,
  ]);

  const stat = fs.statSync(OUTPUT_MP4);
  const probe = probeFile(OUTPUT_MP4);
  const vs = probe.streams.find((st) => st.codec_type === 'video');
  const audioStreams = probe.streams.filter((st) => st.codec_type === 'audio');
  console.log(`\nRendered: ${OUTPUT_MP4}`);
  console.log(`Size: ${(stat.size / (1024 * 1024)).toFixed(2)} MB (${stat.size} bytes)`);
  console.log(`Stream: ${vs.codec_name} ${vs.width}x${vs.height} SAR=${vs.sample_aspect_ratio} fps=${vs.r_frame_rate} pix=${vs.pix_fmt} range=${vs.color_range} cs=${vs.color_space}/${vs.color_primaries}/${vs.color_transfer} dur=${Number(probe.format.duration).toFixed(3)}s audio=${audioStreams.length}`);

  // Technical blackdetect + freezedetect audit
  const detect = runBin('ffmpeg', [
    '-hide_banner',
    '-i', OUTPUT_MP4,
    '-vf', 'blackdetect=d=0.05:pix_th=0.10,freezedetect=n=-60dB:d=0.5',
    '-f', 'null',
    '-',
  ], { allowFail: true });
  const detectLog = `${detect.stdout || ''}\n${detect.stderr || ''}`;
  const blackHits = detectLog.match(/black_start:/g)?.length || 0;
  const freezeHits = detectLog.match(/lavfi\.freezedetect\.freeze_start/g)?.length || 0;
  console.log(`QA detections: blackdetect=${blackHits}, freezedetect=${freezeHits}`);

  // Generate 10-frame master sheet (every 1.0s at 0.5, 1.5, ..., 9.5 -> 5x2 grid)
  const masterFrames = [];
  for (let i = 0; i < 10; i += 1) {
    const ts = 0.5 + i * 1.0;
    const fp = path.join(TEMP_DIR, `master_${i}.png`);
    runBin('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', ts.toFixed(2),
      '-i', OUTPUT_MP4,
      '-frames:v', '1',
      '-vf', 'scale=480:270',
      fp,
    ]);
    masterFrames.push(fp);
  }
  const masterSheet = path.join(QA_DIR, 'montage_master_sheet.png');
  runBin('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...masterFrames.flatMap((f) => ['-i', f]),
    '-filter_complex',
    '[0:v][1:v][2:v][3:v][4:v]hstack=inputs=5[r0];[5:v][6:v][7:v][8:v][9:v]hstack=inputs=5[r1];[r0][r1]vstack=inputs=2',
    masterSheet,
  ]);
  console.log(`Wrote master contact sheet: ${masterSheet}`);

  // Generate 4-frame loop seam check strip (t=9.65, 9.85, 0.00, 0.20)
  const seamFrames = [];
  for (const ts of [9.65, 9.85, 0.0, 0.2]) {
    const fp = path.join(TEMP_DIR, `seam_${ts.toFixed(2)}.png`);
    runBin('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', ts.toFixed(2),
      '-i', OUTPUT_MP4,
      '-frames:v', '1',
      '-vf', 'scale=480:270',
      fp,
    ]);
    seamFrames.push(fp);
  }
  const seamSheet = path.join(QA_DIR, 'montage_loop_seam.png');
  runBin('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...seamFrames.flatMap((f) => ['-i', f]),
    '-filter_complex', '[0:v][1:v][2:v][3:v]hstack=inputs=4',
    seamSheet,
  ]);
  console.log(`Wrote loop seam strip: ${seamSheet}`);
}

const phaseArg = process.argv.find((a) => a.startsWith('--phase='))?.split('=')[1] || 'acquire';
if (phaseArg === 'compare-fawzan') {
  await compareFawzanCandidates();
} else if (phaseArg === 'acquire') {
  await acquireSourcesAndClips();
} else if (phaseArg === 'render') {
  renderMontage();
} else if (phaseArg === 'all') {
  await acquireSourcesAndClips();
  renderMontage();
} else {
  throw new Error(`Unknown phase: ${phaseArg}`);
}
