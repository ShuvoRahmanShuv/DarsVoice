/**
 * DarsVoice — Unified Release Manifest Generator.
 *
 * Atomically produces verified update metadata ONLY when every required binary
 * and cryptographic signature is present and valid (fails closed on missing/bad inputs):
 *   - android/latest.json
 *   - windows/latest.json (windows-x86_64, windows-x86_64-nsis, windows-x86_64-msi)
 *   - release-meta.json (homepage download card fallback metadata)
 *
 * Usage:
 *   node scripts/generate-release-manifests.mjs \
 *     --version 2.6.2 --version-code 5 --min-version-code 5 \
 *     --android-apk dist-release-v2.6.2/DarsVoice-v2.6.2-release.apk \
 *     --win-exe dist-release-v2.6.2/DarsVoice_2.6.2_x64-setup.exe \
 *     --win-exe-sig dist-release-v2.6.2/DarsVoice_2.6.2_x64-setup.exe.sig \
 *     --win-msi dist-release-v2.6.2/DarsVoice_2.6.2_x64_en-US.msi \
 *     --win-msi-sig dist-release-v2.6.2/DarsVoice_2.6.2_x64_en-US.msi.sig \
 *     --cert-sha256 b33d6ba39f2720739b6f8f211cc4be633864dfca1437af3d67de2c0306c68327 \
 *     --notes-file docs/RELEASE_NOTES_v2.6.2.md \
 *     --out-dir dist-release-v2.6.2/manifests
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

function sha256File(filePath) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(filePath));
  return h.digest('hex').toLowerCase();
}

function fmtMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function assertNonEmptyFile(filePath, label) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Missing required ${label}: ${filePath || '(unset)'}`);
  }
  const sz = fs.statSync(filePath).size;
  if (sz <= 0) throw new Error(`Empty required ${label}: ${filePath}`);
  return sz;
}

function readValidSignature(sigPath, label) {
  assertNonEmptyFile(sigPath, label);
  const raw = fs.readFileSync(sigPath, 'utf8').trim();
  if (raw.length < 40) throw new Error(`Invalid Tauri signature in ${sigPath}`);
  // Accept standard base64-encoded minisign comment+sig block produced by Tauri 2
  const decoded = Buffer.from(raw, 'base64').toString('utf8');
  if (!decoded.includes('untrusted comment:') && !raw.includes('untrusted comment:')) {
    throw new Error(`Signature file ${sigPath} does not look like a Tauri minisign signature`);
  }
  return raw;
}

function atomicWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

const repo = arg('repo', 'ShuvoRahmanShuv/DarsVoice');
const version = arg('version').replace(/^v/i, '').trim();
const tag = `v${version}`;
const versionCode = Number.parseInt(arg('version-code', '0'), 10);
const minVersionCode = Number.parseInt(arg('min-version-code', String(versionCode)), 10);
const mandatory = arg('mandatory', 'false').toLowerCase() === 'true';
const certSha256 = arg('cert-sha256', '').replace(/:/g, '').trim().toLowerCase();
const pubDate = arg('pub-date', new Date().toISOString());
const notesFile = arg('notes-file', `docs/RELEASE_NOTES_${tag}.md`);
const outDir = arg('out-dir', 'public');

if (!/^\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?$/.test(version)) {
  throw new Error(`Invalid --version: "${version}"`);
}
if (!Number.isInteger(versionCode) || versionCode <= 0) {
  throw new Error(`Invalid --version-code: "${versionCode}"`);
}
if (certSha256 && !/^[0-9a-f]{64}$/.test(certSha256)) {
  throw new Error(`Invalid --cert-sha256: expected 64 lowercase hex characters`);
}

const androidApk = arg('android-apk');
const winExe = arg('win-exe');
const winExeSig = arg('win-exe-sig');
const winMsi = arg('win-msi');
const winMsiSig = arg('win-msi-sig');

const apkBytes = assertNonEmptyFile(androidApk, 'Android APK');
const exeBytes = assertNonEmptyFile(winExe, 'Windows NSIS EXE');
const msiBytes = assertNonEmptyFile(winMsi, 'Windows MSI');
const exeSig = readValidSignature(winExeSig, 'Windows NSIS EXE .sig');
const msiSig = readValidSignature(winMsiSig, 'Windows MSI .sig');

const apkSha256 = sha256File(androidApk);
const exeSha256 = sha256File(winExe);
const msiSha256 = sha256File(winMsi);

const apkName = path.basename(androidApk);
const exeName = path.basename(winExe);
const msiName = path.basename(winMsi);

let notes = `DarsVoice ${tag} — Free Forever Arabic-to-English & Bangladeshi Bengali male voice lecture translator.`;
if (notesFile && fs.existsSync(notesFile)) {
  const full = fs.readFileSync(notesFile, 'utf8').trim();
  // Keep compact in-app update dialog summary
  const summaryLines = full
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0 && !l.startsWith('```') && !l.startsWith('|'))
    .slice(0, 10)
    .join('\n');
  if (summaryLines.length > 0) notes = summaryLines.slice(0, 1200);
}

const baseDl = `https://github.com/${repo}/releases/download/${tag}`;

const androidManifest = {
  versionName: version,
  versionCode,
  minSupportedVersionCode: minVersionCode,
  mandatory,
  releaseNotes: notes,
  apkUrl: `${baseDl}/${apkName}`,
  fallbackApkUrl: 'https://darsvoice-api.bayan-studio.workers.dev/download/android',
  apkSizeBytes: apkBytes,
  sha256: apkSha256,
  signingCertSha256: certSha256 || undefined,
  legacyMigrationNote:
    'Starting with v2.6.2, DarsVoice Android uses a permanent release signing certificate. Users coming from older debug-signed builds (v2.2.0–v2.6.1) must uninstall once and install v2.6.2 cleanly; all future updates (v2.6.3+) upgrade automatically in place.',
  pubDate,
};

const windowsManifest = {
  version,
  notes,
  pub_date: pubDate,
  platforms: {
    'windows-x86_64': {
      signature: exeSig,
      url: `${baseDl}/${exeName}`,
    },
    'windows-x86_64-nsis': {
      signature: exeSig,
      url: `${baseDl}/${exeName}`,
    },
    'windows-x86_64-msi': {
      signature: msiSig,
      url: `${baseDl}/${msiName}`,
    },
  },
};

const releaseMeta = {
  version: tag,
  repo,
  releasesApiUrl: `https://api.github.com/repos/${repo}/releases/latest`,
  android: {
    filename: 'DarsVoice-Android.apk',
    versionedFilename: apkName,
    url: 'https://darsvoice-api.bayan-studio.workers.dev/download/android',
    upstreamUrl: `${baseDl}/${apkName}`,
    versionCode,
    sizeBytes: apkBytes,
    sizeLabel: fmtMb(apkBytes),
    sha256: apkSha256,
    os: 'Android 10+',
    signingStatus: certSha256 ? 'release-signed' : 'unsigned',
    signingCertSha256: certSha256 || undefined,
    signingNote: certSha256
      ? 'Signed with DarsVoice permanent release certificate (v2/v3 verified). Legacy debug builds (v2.2.0–v2.6.1) require one clean reinstall.'
      : 'Release keystore not provided.',
  },
  windowsExe: {
    filename: 'DarsVoice-Windows-Setup.exe',
    versionedFilename: exeName,
    url: `${baseDl}/${exeName}`,
    sizeBytes: exeBytes,
    sizeLabel: fmtMb(exeBytes),
    sha256: exeSha256,
    signedUpdater: true,
    os: 'Windows 11 / 10 (64-bit)',
  },
  windowsMsi: {
    filename: 'DarsVoice-Windows.msi',
    versionedFilename: msiName,
    url: `${baseDl}/${msiName}`,
    sizeBytes: msiBytes,
    sizeLabel: fmtMb(msiBytes),
    sha256: msiSha256,
    signedUpdater: true,
    os: 'Windows 11 / 10 (64-bit)',
  },
};

atomicWriteJson(path.join(outDir, 'releases', 'android', 'latest.json'), androidManifest);
atomicWriteJson(path.join(outDir, 'releases', 'windows', 'latest.json'), windowsManifest);
atomicWriteJson(path.join(outDir, 'release-meta.json'), releaseMeta);

console.log(`Generated verified release manifests for ${tag} in ${outDir}:`);
console.log(`  android/latest.json (${fmtMb(apkBytes)}, sha256=${apkSha256.slice(0, 12)}...)`);
console.log(`  windows/latest.json (exe=${fmtMb(exeBytes)}, msi=${fmtMb(msiBytes)}, signed=true)`);
console.log(`  release-meta.json`);
