<#
.SYNOPSIS
  One-shot authenticated publisher for DarsVoice v2.6.2 GitHub Release + CI Secrets + Pages Update Manifests.
  Run AFTER `gh auth login` (never prints or echoes secrets).
#>
$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$KeyDir = 'C:\Users\HP\.darsvoice\keys'
$DistDir = Join-Path $RepoRoot 'dist-release-v2.6.2'

# 1. Verify gh authentication
gh auth status
if ($LASTEXITCODE -ne 0) { throw 'Run `gh auth login` first.' }

# 2. Load signing credentials locally (never echoed)
$andVars = @{}
Get-Content (Join-Path $KeyDir 'android-signing.env.local') | ForEach-Object {
  if ($_ -match '^([^=]+)=(.*)$') { $andVars[$matches[1]] = $matches[2] }
}
$tauriVars = @{}
Get-Content (Join-Path $KeyDir 'tauri-signing.env.local') | ForEach-Object {
  if ($_ -match '^([^=]+)=(.*)$') { $tauriVars[$matches[1]] = $matches[2] }
}

# 3. Upload GitHub Actions secrets via stdin (zero secret exposure)
$jksB64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($andVars['DARSVOICE_ANDROID_KEYSTORE_PATH']))
$jksB64 | gh secret set ANDROID_KEYSTORE_BASE64 --repo ShuvoRahmanShuv/DarsVoice
$andVars['DARSVOICE_ANDROID_KEYSTORE_PASSWORD'] | gh secret set ANDROID_KEYSTORE_PASSWORD --repo ShuvoRahmanShuv/DarsVoice
$andVars['DARSVOICE_ANDROID_KEY_ALIAS'] | gh secret set ANDROID_KEY_ALIAS --repo ShuvoRahmanShuv/DarsVoice
$andVars['DARSVOICE_ANDROID_KEY_PASSWORD'] | gh secret set ANDROID_KEY_PASSWORD --repo ShuvoRahmanShuv/DarsVoice
Get-Content $tauriVars['TAURI_SIGNING_PRIVATE_KEY_PATH'] -Raw | gh secret set TAURI_SIGNING_PRIVATE_KEY --repo ShuvoRahmanShuv/DarsVoice
$tauriVars['TAURI_SIGNING_PRIVATE_KEY_PASSWORD'] | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo ShuvoRahmanShuv/DarsVoice
Write-Host 'Configured 6 GitHub Actions signing secrets.'

# 4. Upload verified v2.6.2 release assets & manifests (refuses overwriting existing v2.6.2 tag)
Push-Location $RepoRoot
$assets = @(
  (Join-Path $DistDir 'DarsVoice-v2.6.2-release.apk'),
  (Join-Path $DistDir 'DarsVoice-Android.apk'),
  (Join-Path $DistDir 'DarsVoice-v2.6.2.aab'),
  (Join-Path $DistDir 'DarsVoice_2.6.2_x64-setup.exe'),
  (Join-Path $DistDir 'DarsVoice_2.6.2_x64-setup.exe.sig'),
  (Join-Path $DistDir 'DarsVoice-Windows-Setup.exe'),
  (Join-Path $DistDir 'DarsVoice_2.6.2_x64_en-US.msi'),
  (Join-Path $DistDir 'DarsVoice_2.6.2_x64_en-US.msi.sig'),
  (Join-Path $DistDir 'DarsVoice-Windows.msi'),
  (Join-Path $DistDir 'manifests\releases\android\latest.json'),
  (Join-Path $DistDir 'manifests\releases\windows\latest.json')
)
foreach ($a in $assets) { if (-not (Test-Path $a)) { throw "Missing artifact: $a" } }

gh release create v2.6.2 @assets `
  --title 'DarsVoice v2.6.2' `
  --notes-file (Join-Path $RepoRoot 'docs\RELEASE_NOTES_v2.6.2.md') `
  --target main `
  --repo ShuvoRahmanShuv/DarsVoice
if ($LASTEXITCODE -ne 0) { throw 'gh release create failed.' }

# 5. Copy verified manifests into public/ now that GitHub Release URLs are live (zero 404s!)
New-Item -ItemType Directory -Force -Path (Join-Path $RepoRoot 'public\releases\android'), (Join-Path $RepoRoot 'public\releases\windows') | Out-Null
Copy-Item (Join-Path $DistDir 'manifests\releases\android\latest.json') (Join-Path $RepoRoot 'public\releases\android\latest.json') -Force
Copy-Item (Join-Path $DistDir 'manifests\releases\windows\latest.json') (Join-Path $RepoRoot 'public\releases\windows\latest.json') -Force
Copy-Item (Join-Path $DistDir 'manifests\release-meta.json') (Join-Path $RepoRoot 'public\release-meta.json') -Force

# 6. Redeploy Cloudflare Pages with live update manifests
$env:WRANGLER_HIDE_BANNER = 'true'
node C:\Users\HP\AppData\Local\npm-cache\_npx\32026684e21afda6\node_modules\wrangler\bin\wrangler.js pages deploy public --project-name darsvoice --branch main
Pop-Location
Write-Host 'Published v2.6.2 release + update manifests successfully!'
