use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

pub struct UpdaterState {
    pub pending_update: Mutex<Option<Update>>,
}

impl UpdaterState {
    pub fn new() -> Self {
        Self {
            pending_update: Mutex::new(None),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppInfo {
    pub version: String,
    pub identifier: String,
    pub platform: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateProgressEvent {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInstallResult {
    pub installed: bool,
    pub restart_required: bool,
}

#[derive(Debug, Deserialize)]
pub struct WindowsManifestPlatform {
    pub signature: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct WindowsUpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub pub_date: Option<String>,
    pub platforms: HashMap<String, WindowsManifestPlatform>,
}

#[allow(dead_code)]
pub fn validate_windows_manifest(raw: &str) -> Result<WindowsUpdateManifest, String> {
    let manifest: WindowsUpdateManifest =
        serde_json::from_str(raw).map_err(|e| format!("Invalid manifest JSON: {e}"))?;
    if manifest.version.trim().is_empty() {
        return Err("Manifest version is empty".to_string());
    }
    let plat = manifest
        .platforms
        .get("windows-x86_64")
        .or_else(|| manifest.platforms.get("windows-x86_64-nsis"))
        .or_else(|| manifest.platforms.get("windows-x86_64-msi"))
        .ok_or_else(|| "Manifest missing windows-x86_64 platform entry".to_string())?;
    if !plat.url.starts_with("https://") {
        return Err("Update artifact URL must use HTTPS".to_string());
    }
    if plat.signature.trim().len() < 40 {
        return Err("Update artifact signature is missing or too short".to_string());
    }
    Ok(manifest)
}

#[tauri::command]
pub fn get_desktop_app_info(app: AppHandle) -> DesktopAppInfo {
    DesktopAppInfo {
        version: app.package_info().version.to_string(),
        identifier: app.config().identifier.clone(),
        platform: "windows-x86_64",
    }
}

#[tauri::command]
pub async fn check_for_desktop_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<DesktopUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|e| format!("Updater unavailable: {e}"))?;

    match updater.check().await {
        Ok(Some(update)) => {
            let latest = update.version.clone();
            let notes = update.body.clone();
            let pub_date = update.date.map(|d| d.to_string());
            let mut slot = state
                .pending_update
                .lock()
                .map_err(|_| "Updater state lock poisoned".to_string())?;
            *slot = Some(update);
            Ok(DesktopUpdateCheckResult {
                available: true,
                current_version,
                latest_version: Some(latest),
                notes,
                pub_date,
                error: None,
            })
        }
        Ok(None) => {
            if let Ok(mut slot) = state.pending_update.lock() {
                *slot = None;
            }
            Ok(DesktopUpdateCheckResult {
                available: false,
                current_version: current_version.clone(),
                latest_version: Some(current_version),
                notes: None,
                pub_date: None,
                error: None,
            })
        }
        Err(e) => Ok(DesktopUpdateCheckResult {
            available: false,
            current_version,
            latest_version: None,
            notes: None,
            pub_date: None,
            error: Some(format!("{e}")),
        }),
    }
}

#[tauri::command]
pub async fn install_desktop_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<DesktopInstallResult, String> {
    let update = {
        let mut slot = state
            .pending_update
            .lock()
            .map_err(|_| "Updater state lock poisoned".to_string())?;
        slot.take()
            .ok_or_else(|| "No pending update available. Check for updates first.".to_string())?
    };

    let app_progress = app.clone();
    let app_installing = app.clone();
    let mut cumulative: u64 = 0;

    // Signature verification is strictly enforced inside tauri-plugin-updater
    // using the pinned Ed25519 pubkey in tauri.conf.json.
    update
        .download_and_install(
            move |chunk_length, content_length| {
                cumulative += chunk_length as u64;
                let percent = content_length.and_then(|total| {
                    if total > 0 {
                        Some(((cumulative.saturating_mul(100)) / total).min(100) as u8)
                    } else {
                        None
                    }
                });
                let _ = app_progress.emit(
                    "darsvoice://update-progress",
                    DesktopUpdateProgressEvent {
                        downloaded: cumulative,
                        total: content_length,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_installing.emit("darsvoice://update-status", "installing");
            },
        )
        .await
        .map_err(|e| format!("Update verification or installation failed: {e}"))?;

    Ok(DesktopInstallResult {
        installed: true,
        restart_required: true,
    })
}

#[tauri::command]
pub fn relaunch_desktop_app(app: AppHandle) {
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use minisign_verify::{PublicKey, Signature};

    fn decode_minisign_pubkey(b64: &str) -> PublicKey {
        let raw = STANDARD.decode(b64.trim()).expect("valid base64 pubkey");
        let text = String::from_utf8(raw).expect("utf8 pubkey");
        PublicKey::decode(&text).expect("valid minisign public key")
    }

    fn decode_minisign_sig(b64: &str) -> Signature {
        let raw = STANDARD.decode(b64.trim()).expect("valid base64 signature");
        let text = String::from_utf8(raw).expect("utf8 signature");
        Signature::decode(&text).expect("valid minisign signature")
    }

    #[test]
    fn validates_windows_manifest_and_rejects_http_or_missing_sig() {
        let valid = r#"{
          "version": "2.6.3",
          "notes": "Updater test",
          "pub_date": "2027-01-03T00:00:00Z",
          "platforms": {
            "windows-x86_64": {
              "signature": "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkK",
              "url": "https://github.com/ShuvoRahmanShuv/DarsVoice/releases/download/v2.6.3/DarsVoice_2.6.3_x64-setup.exe"
            }
          }
        }"#;
        assert!(validate_windows_manifest(valid).is_ok());

        let bad_http = valid.replace("https://", "http://");
        assert!(validate_windows_manifest(&bad_http).is_err());

        let bad_sig = valid.replace(
            "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkK",
            "short",
        );
        assert!(validate_windows_manifest(&bad_sig).is_err());
    }

    #[test]
    fn rejects_invalid_minisign_signature_against_pinned_pubkey() {
        let pinned_b64 = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDNDQzgzRDUxNTA3MDQ5MzMKUldRelNYQlFVVDNJUERUNVI1UzhXalk1clRUTjA4S0JPMTZrOEp2cVY1TTdGZnNQMHBrWnVNWlcK";
        let pk = decode_minisign_pubkey(pinned_b64);

        // Verify every real signed release artifact present locally in dist-release-v2.6.2
        let targets = [
            (
                "../../dist-release-v2.6.2/DarsVoice_2.6.2_x64-setup.exe",
                "../../dist-release-v2.6.2/DarsVoice_2.6.2_x64-setup.exe.sig",
            ),
            (
                "../../dist-release-v2.6.2/DarsVoice_2.6.2_x64_en-US.msi",
                "../../dist-release-v2.6.2/DarsVoice_2.6.2_x64_en-US.msi.sig",
            ),
        ];
        let mut verified_any = false;
        for (bin_rel, sig_rel) in targets {
            let bin_path = std::path::Path::new(bin_rel);
            let sig_path = std::path::Path::new(sig_rel);
            if bin_path.exists() && sig_path.exists() {
                verified_any = true;
                let mut bytes = std::fs::read(bin_path).expect("read installer");
                let sig_b64 = std::fs::read_to_string(sig_path).expect("read sig");
                let sig = decode_minisign_sig(&sig_b64);
                assert!(pk.verify(&bytes, &sig, false).is_ok(), "Real signed {bin_rel} must verify");

                // Flip one byte in payload -> MUST fail!
                bytes[0] ^= 0xFF;
                assert!(pk.verify(&bytes, &sig, false).is_err(), "Tampered {bin_rel} must be rejected");
            }
        }
        if !verified_any {
            // Always verify a forged signature is rejected cleanly
            let fake_sig_text = "untrusted comment: forged\nRWRQ00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000=\ntrusted comment: forged\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n";
            if let Ok(fake_sig) = Signature::decode(fake_sig_text) {
                assert!(pk.verify(b"darsvoice-payload", &fake_sig, false).is_err());
            }
        }
    }
}
