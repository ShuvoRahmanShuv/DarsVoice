mod audio_capture;
mod audio_playback;
mod updater;

use audio_capture::{find_child_webview2_pid, CaptureController};
use audio_playback::{list_output_devices, PlaybackController};
use updater::{
    check_for_desktop_update, get_desktop_app_info, install_desktop_update, relaunch_desktop_app,
    UpdaterState,
};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, State};

struct DesktopState {
    capture: Mutex<CaptureController>,
    playback: PlaybackController,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopAudioStatus {
    capturing: bool,
    target_pid: Option<u32>,
    host_pid: u32,
    output_devices: Vec<String>,
    isolation_mode: &'static str,
}

#[tauri::command]
fn start_process_loopback_capture(
    app: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<DesktopAudioStatus, String> {
    let host_pid = std::process::id();
    let mut cap = state
        .capture
        .lock()
        .map_err(|_| "Capture lock poisoned".to_string())?;
    let target_pid = cap.start(app, host_pid)?;
    Ok(DesktopAudioStatus {
        capturing: true,
        target_pid: Some(target_pid),
        host_pid,
        output_devices: list_output_devices(),
        isolation_mode: "WASAPI_PROCESS_LOOPBACK_WEBVIEW2_TREE_HOST_CPAL",
    })
}

#[tauri::command]
fn stop_process_loopback_capture(state: State<'_, DesktopState>) -> Result<(), String> {
    let mut cap = state
        .capture
        .lock()
        .map_err(|_| "Capture lock poisoned".to_string())?;
    cap.stop();
    Ok(())
}

#[tauri::command]
fn push_translated_pcm(
    state: State<'_, DesktopState>,
    pcm_base64: String,
    sample_rate: Option<u32>,
) -> Result<(), String> {
    state
        .playback
        .push_pcm16_base64(&pcm_base64, sample_rate.unwrap_or(24000))
}

#[tauri::command]
fn set_playback_volume(state: State<'_, DesktopState>, volume: f32) -> Result<(), String> {
    state.playback.set_volume(volume);
    Ok(())
}

#[tauri::command]
fn flush_translated_audio(state: State<'_, DesktopState>) -> Result<(), String> {
    state.playback.flush();
    Ok(())
}

#[tauri::command]
fn list_audio_output_devices() -> Vec<String> {
    list_output_devices()
}

#[tauri::command]
fn get_desktop_audio_status(state: State<'_, DesktopState>) -> Result<DesktopAudioStatus, String> {
    let host_pid = std::process::id();
    let cap = state
        .capture
        .lock()
        .map_err(|_| "Capture lock poisoned".to_string())?;
    Ok(DesktopAudioStatus {
        capturing: cap.is_running(),
        target_pid: cap.target_pid().or_else(|| find_child_webview2_pid(host_pid)),
        host_pid,
        output_devices: list_output_devices(),
        isolation_mode: "WASAPI_PROCESS_LOOPBACK_WEBVIEW2_TREE_HOST_CPAL",
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = DesktopState {
        capture: Mutex::new(CaptureController::new()),
        playback: PlaybackController::new(),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(state)
        .manage(UpdaterState::new())
        .invoke_handler(tauri::generate_handler![
            start_process_loopback_capture,
            stop_process_loopback_capture,
            push_translated_pcm,
            set_playback_volume,
            flush_translated_audio,
            list_audio_output_devices,
            get_desktop_audio_status,
            get_desktop_app_info,
            check_for_desktop_update,
            install_desktop_update,
            relaunch_desktop_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DarsVoice desktop application");
}
