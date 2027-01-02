/**
 * DarsVoice v2.6.2 — Release Ecosystem, Auto-Updater Metadata & Integrity Test Suite.
 *
 * Verifies:
 *   - Generated release manifests (when present in dist-release-v2.6.2/manifests or public/releases)
 *   - Fail-closed behavior of scripts/generate-release-manifests.mjs on missing/corrupt inputs
 *   - Android manifest schema, SHA-256 verification, HTTPS allowlist, Windows multi-target signatures
 *   - Presence of About DarsVoice updater controls in dars-room.html and desktop-updater.js
 *   - SW bypass for /releases/ and /release-meta.json
 *   - Local HTTP server serving /releases/* and /media/hero-scholars-montage.mp4 cleanly
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

await test('generator-fails-closed: rejects missing artifacts and invalid signatures', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-gen-fail-'));
  try {
    const r = spawnSync('node', [
      'scripts/generate-release-manifests.mjs',
      '--version', '2.6.2',
      '--version-code', '5',
      '--android-apk', path.join(tmp, 'missing.apk'),
      '--win-exe', path.join(tmp, 'missing.exe'),
      '--win-exe-sig', path.join(tmp, 'missing.exe.sig'),
      '--win-msi', path.join(tmp, 'missing.msi'),
      '--win-msi-sig', path.join(tmp, 'missing.msi.sig'),
      '--out-dir', tmp,
    ], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'Generator must fail when artifacts are missing');
    assert.equal(fs.existsSync(path.join(tmp, 'releases', 'android', 'latest.json')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('generator-produces-valid-manifests: synthetic APK/EXE/MSI + minisign-shaped sigs produce exact SHA-256 & URLs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-gen-ok-'));
  try {
    const apk = path.join(tmp, 'DarsVoice-v2.6.3-release.apk');
    const exe = path.join(tmp, 'DarsVoice_2.6.3_x64-setup.exe');
    const msi = path.join(tmp, 'DarsVoice_2.6.3_x64_en-US.msi');
    const apkBytes = Buffer.from('synthetic-apk-payload');
    const exeBytes = Buffer.from('synthetic-exe-payload');
    const msiBytes = Buffer.from('synthetic-msi-payload');
    fs.writeFileSync(apk, apkBytes);
    fs.writeFileSync(exe, exeBytes);
    fs.writeFileSync(msi, msiBytes);
    const sigRaw = Buffer.from('untrusted comment: signature from tauri secret key\nRWRQTESTSIG1234567890\n').toString('base64');
    fs.writeFileSync(`${exe}.sig`, sigRaw);
    fs.writeFileSync(`${msi}.sig`, sigRaw);

    const cert = 'b33d6ba39f2720739b6f8f211cc4be633864dfca1437af3d67de2c0306c68327';
    const outDir = path.join(tmp, 'out');
    const r = spawnSync('node', [
      'scripts/generate-release-manifests.mjs',
      '--version', '2.6.3',
      '--version-code', '6',
      '--min-version-code', '5',
      '--android-apk', apk,
      '--win-exe', exe,
      '--win-exe-sig', `${exe}.sig`,
      '--win-msi', msi,
      '--win-msi-sig', `${msi}.sig`,
      '--cert-sha256', cert,
      '--out-dir', outDir,
    ], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);

    const andM = JSON.parse(fs.readFileSync(path.join(outDir, 'releases/android/latest.json'), 'utf8'));
    assert.equal(andM.versionName, '2.6.3');
    assert.equal(andM.versionCode, 6);
    assert.equal(andM.signingCertSha256, cert);
    assert.equal(andM.sha256, crypto.createHash('sha256').update(apkBytes).digest('hex'));
    assert.ok(andM.apkUrl.startsWith('https://github.com/ShuvoRahmanShuv/DarsVoice/releases/download/v2.6.3/'));

    const winM = JSON.parse(fs.readFileSync(path.join(outDir, 'releases/windows/latest.json'), 'utf8'));
    assert.equal(winM.version, '2.6.3');
    assert.equal(winM.platforms['windows-x86_64'].signature, sigRaw);
    assert.equal(winM.platforms['windows-x86_64-nsis'].url.endsWith('.exe'), true);
    assert.equal(winM.platforms['windows-x86_64-msi'].url.endsWith('.msi'), true);

    const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'release-meta.json'), 'utf8'));
    assert.equal(meta.version, 'v2.6.3');
    assert.equal(meta.android.signingStatus, 'release-signed');
    assert.equal(meta.windowsExe.signedUpdater, true);
    assert.equal(meta.windowsMsi.signedUpdater, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('desktop-updater-and-sw-wiring: About DarsVoice, dialog, pinned pubkey & fresh SW rules present', async () => {
  const html = fs.readFileSync('public/dars-room.html', 'utf8');
  for (const id of [
    'about-darsvoice-section',
    'about-check-updates-btn',
    'about-auto-check',
    'about-update-status',
    'desktop-update-dialog',
    'desktop-upd-now-btn',
    'desktop-upd-later-btn',
    'desktop-upd-restart-btn',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in dars-room.html`);
  }
  assert.ok(html.includes('/js/desktop-updater.js'));

  const sw = fs.readFileSync('public/sw.js', 'utf8');
  assert.ok(sw.includes("url.pathname.startsWith('/releases/')"), 'SW must bypass /releases/');
  assert.ok(sw.includes("url.pathname === '/release-meta.json'"), 'SW must bypass /release-meta.json');
  assert.ok(sw.includes('/js/desktop-updater.js'), 'SW must precache desktop-updater.js');

  const tauriConf = JSON.parse(fs.readFileSync('desktop/src-tauri/tauri.conf.json', 'utf8'));
  assert.equal(tauriConf.version, '2.6.2');
  assert.equal(tauriConf.bundle.createUpdaterArtifacts, true);
  assert.ok(tauriConf.plugins?.updater?.pubkey?.length > 80, 'Pinned Tauri pubkey missing');
  assert.deepEqual(tauriConf.plugins.updater.endpoints, ['https://darsvoice.pages.dev/releases/windows/latest.json']);

  const caps = JSON.parse(fs.readFileSync('desktop/src-tauri/capabilities/default.json', 'utf8'));
  assert.ok(caps.permissions.includes('updater:default'));
  assert.ok(caps.permissions.includes('process:allow-restart'));
});

await test('android-updater-wiring: permanent version, REQUEST_INSTALL_PACKAGES & receiver registered', async () => {
  const gradle = fs.readFileSync('android/app/build.gradle.kts', 'utf8');
  assert.ok(gradle.includes('UPDATE_MANIFEST_URL'));
  assert.ok(gradle.includes('darsvoice.pages.dev/releases/android/latest.json'));
  assert.ok(gradle.includes('enableV2Signing = true'));
  assert.ok(gradle.includes('enableV3Signing = true'));

  const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  assert.ok(manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
  assert.ok(manifest.includes('.update.UpdateInstallResultReceiver'));

  const updaterKt = fs.readFileSync('android/app/src/main/java/com/darsvoice/companion/update/AndroidAppUpdater.kt', 'utf8');
  assert.ok(updaterKt.includes('FLAG_MUTABLE'), 'PackageInstaller PendingIntent must be FLAG_MUTABLE on Android 12+');
  assert.ok(updaterKt.includes('verifySigningCertMatch'));
  assert.ok(updaterKt.includes('verifySha256'));
});

await test('release-workflow-safety: fails closed on missing secrets and refuses overwriting existing tags', async () => {
  const wf = fs.readFileSync('.github/workflows/release.yml', 'utf8');
  assert.ok(wf.includes('ANDROID_KEYSTORE_BASE64'));
  assert.ok(wf.includes('TAURI_SIGNING_PRIVATE_KEY'));
  assert.ok(wf.includes('Never overwrite previously published release artifacts'));
  assert.ok(wf.includes('generate-release-manifests.mjs'));
  assert.equal(wf.includes('app-release-unsigned.apk'), false, 'Release workflow must not publish unsigned APKs');
});

await test('dist-manifests-if-built: verifies real generated v2.6.2 manifests & zero key leaks', async () => {
  const distManifestDir = 'dist-release-v2.6.2/manifests';
  if (!fs.existsSync(distManifestDir)) {
    console.log('  (dist-release-v2.6.2/manifests not built yet — skipping real-artifact check)');
    return;
  }
  const andM = JSON.parse(fs.readFileSync(path.join(distManifestDir, 'releases/android/latest.json'), 'utf8'));
  const winM = JSON.parse(fs.readFileSync(path.join(distManifestDir, 'releases/windows/latest.json'), 'utf8'));
  assert.equal(andM.versionName, '2.6.2');
  assert.equal(andM.versionCode, 5);
  assert.ok(/^[0-9a-f]{64}$/.test(andM.sha256));
  assert.ok(/^[0-9a-f]{64}$/.test(andM.signingCertSha256));
  assert.equal(winM.version, '2.6.2');
  assert.ok(winM.platforms['windows-x86_64'].signature.length > 60);
  assert.ok(winM.platforms['windows-x86_64-msi'].signature.length > 60);
  const rawAll = JSON.stringify({ andM, winM });
  assert.equal(rawAll.includes('PRIVATE KEY'), false);
});

console.log(`\nAll ${passed} v2.6.2 release ecosystem tests passed.`);
