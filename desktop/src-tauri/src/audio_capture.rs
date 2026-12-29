use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use tauri::{AppHandle, Emitter};

pub const CAPTURE_SAMPLE_RATE: u32 = 16000;
pub const CHUNK_SAMPLES_100MS: usize = 1600;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PcmFramePayload {
    pub pcm16k_base64: String,
    pub rms: f32,
    pub raw_rms: f32,
    pub samples: usize,
}

pub fn compute_rms_i16(samples: &[i16]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f64 = samples
        .iter()
        .map(|&s| {
            let v = s as f64 / 32768.0;
            v * v
        })
        .sum();
    (sum_sq / samples.len() as f64).sqrt() as f32
}

/// Gently lifts quiet WebView2 playback into an ideal ASR/Live Translate level
/// without clipping loud passages or boosting dead silence.
pub fn apply_adaptive_gain(samples: &mut [i16]) -> f32 {
    let raw = compute_rms_i16(samples);
    if raw < 0.001 || raw >= 0.06 {
        return raw;
    }
    let peak = samples
        .iter()
        .map(|s| s.unsigned_abs() as f32 / 32768.0)
        .fold(0.0_f32, f32::max);
    let desired = (0.09_f32 / raw).min(8.0);
    let headroom = if peak > 0.001 { 0.90 / peak } else { 1.0 };
    let gain = desired.min(headroom).max(1.0);
    for s in samples.iter_mut() {
        let boosted = (*s as f32 * gain).clamp(i16::MIN as f32, i16::MAX as f32);
        *s = boosted as i16;
    }
    raw
}

pub struct CaptureController {
    running: Arc<AtomicBool>,
    target_pid: Arc<AtomicU32>,
    worker: Option<JoinHandle<()>>,
}

impl CaptureController {
    pub fn new() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            target_pid: Arc::new(AtomicU32::new(0)),
            worker: None,
        }
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub fn target_pid(&self) -> Option<u32> {
        let p = self.target_pid.load(Ordering::Relaxed);
        if p == 0 { None } else { Some(p) }
    }

    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        self.target_pid.store(0, Ordering::Relaxed);
    }

    #[cfg(windows)]
    pub fn start(&mut self, app: AppHandle, host_pid: u32) -> Result<u32, String> {
        self.stop();

        let webview_pid = find_child_webview2_pid(host_pid)
            .ok_or_else(|| "Could not find embedded WebView2 child process yet. Wait for the lecture window to finish loading and retry.".to_string())?;

        self.target_pid.store(webview_pid, Ordering::Relaxed);
        self.running.store(true, Ordering::SeqCst);
        let running = Arc::clone(&self.running);

        let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();

        let handle = thread::spawn(move || {
            let res = run_wasapi_process_loopback(webview_pid, running.clone(), app, tx);
            if let Err(err) = res {
                eprintln!("DarsVoice process-loopback stopped with error: {err}");
            }
            running.store(false, Ordering::SeqCst);
        });

        match rx.recv_timeout(std::time::Duration::from_secs(6)) {
            Ok(Ok(())) => {
                self.worker = Some(handle);
                Ok(webview_pid)
            }
            Ok(Err(e)) => {
                self.stop();
                Err(e)
            }
            Err(_) => {
                self.stop();
                Err("Timed out waiting for Windows 11 WASAPI Process-Loopback activation.".into())
            }
        }
    }

    #[cfg(not(windows))]
    pub fn start(&mut self, _app: AppHandle, _host_pid: u32) -> Result<u32, String> {
        Err("Native WASAPI Process-Loopback is Windows 11 only.".into())
    }
}

impl Drop for CaptureController {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
pub fn find_child_webview2_pid(host_pid: u32) -> Option<u32> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };

    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        let mut rows: Vec<(u32, u32, String)> = Vec::new();
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                rows.push((entry.th32ProcessID, entry.th32ParentProcessID, name));
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);

        // Prefer the direct root msedgewebview2.exe child spawned by host_pid so
        // PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE covers its audio utility subprocess!
        rows.iter()
            .find(|(_, ppid, name)| *ppid == host_pid && name == "msedgewebview2.exe")
            .or_else(|| rows.iter().find(|(_, _, name)| name == "msedgewebview2.exe"))
            .map(|(pid, _, _)| *pid)
    }
}

#[cfg(not(windows))]
pub fn find_child_webview2_pid(_host_pid: u32) -> Option<u32> {
    None
}

#[cfg(windows)]
mod win_loopback {
    use super::*;
    use std::ffi::c_void;
    use std::sync::mpsc::Sender;
    use windows::core::{implement, Interface, HRESULT, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows::Win32::Media::Audio::{
        ActivateAudioInterfaceAsync, IActivateAudioInterfaceAsyncOperation,
        IActivateAudioInterfaceCompletionHandler, IActivateAudioInterfaceCompletionHandler_Impl,
        IAudioCaptureClient, IAudioClient, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_LOOPBACK,
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, AUDIOCLIENT_ACTIVATION_PARAMS,
        AUDIOCLIENT_ACTIVATION_PARAMS_0, AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, WAVEFORMATEX, WAVE_FORMAT_PCM,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject};
    use windows::Win32::System::Variant::VT_BLOB;

    #[repr(C)]
    struct RawBlobPropVariant {
        vt: u16,
        w_reserved1: u16,
        w_reserved2: u16,
        w_reserved3: u16,
        cb_size: u32,
        p_blob_data: *mut u8,
    }

    #[implement(IActivateAudioInterfaceCompletionHandler)]
    struct ActivationHandler {
        event: HANDLE,
    }

    impl IActivateAudioInterfaceCompletionHandler_Impl for ActivationHandler_Impl {
        fn ActivateCompleted(
            &self,
            _activateoperation: Option<&IActivateAudioInterfaceAsyncOperation>,
        ) -> windows::core::Result<()> {
            unsafe {
                let _ = SetEvent(self.event);
            }
            Ok(())
        }
    }

    pub fn run_loopback(
        target_pid: u32,
        running: Arc<AtomicBool>,
        app: AppHandle,
        ready_tx: Sender<Result<(), String>>,
    ) -> Result<(), String> {
        unsafe {
            let co_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            if co_hr.is_err() {
                let msg = format!("CoInitializeEx failed: {co_hr:?}");
                let _ = ready_tx.send(Err(msg.clone()));
                return Err(msg);
            }

            let res = run_loopback_inner(target_pid, running, app, &ready_tx);
            CoUninitialize();
            res
        }
    }

    unsafe fn run_loopback_inner(
        target_pid: u32,
        running: Arc<AtomicBool>,
        app: AppHandle,
        ready_tx: &Sender<Result<(), String>>,
    ) -> Result<(), String> {
        let params = AUDIOCLIENT_ACTIVATION_PARAMS {
            ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
            Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
                ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                    TargetProcessId: target_pid,
                    ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
                },
            },
        };

        let raw_pv = RawBlobPropVariant {
            vt: VT_BLOB.0,
            w_reserved1: 0,
            w_reserved2: 0,
            w_reserved3: 0,
            cb_size: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
            p_blob_data: &params as *const _ as *mut u8,
        };
        assert_eq!(
            std::mem::size_of::<RawBlobPropVariant>(),
            std::mem::size_of::<windows_core::PROPVARIANT>(),
            "PROPVARIANT layout mismatch"
        );
        let pv_ptr = &raw_pv as *const RawBlobPropVariant as *const windows_core::PROPVARIANT;

        let event = CreateEventW(None, true, false, PCWSTR::null())
            .map_err(|e| {
                let msg = format!("CreateEventW failed: {e}");
                let _ = ready_tx.send(Err(msg.clone()));
                msg
            })?;

        let handler: IActivateAudioInterfaceCompletionHandler = ActivationHandler { event }.into();
        let async_op = ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(pv_ptr),
            &handler,
        )
        .map_err(|e| {
            let _ = CloseHandle(event);
            let msg = format!("ActivateAudioInterfaceAsync failed (Windows 11/10 20H2+ required): {e}");
            let _ = ready_tx.send(Err(msg.clone()));
            msg
        })?;

        let wait = WaitForSingleObject(event, 5000);
        let _ = CloseHandle(event);
        if wait != WAIT_OBJECT_0 {
            let msg = "WASAPI Process-Loopback activation timed out.".to_string();
            let _ = ready_tx.send(Err(msg.clone()));
            return Err(msg);
        }

        let mut act_hr = HRESULT(0);
        let mut activated = None;
        async_op
            .GetActivateResult(&mut act_hr, &mut activated)
            .map_err(|e| {
                let msg = format!("GetActivateResult failed: {e}");
                let _ = ready_tx.send(Err(msg.clone()));
                msg
            })?;
        if act_hr.is_err() {
            let msg = format!("Process-Loopback HRESULT error: 0x{:08X}", act_hr.0 as u32);
            let _ = ready_tx.send(Err(msg.clone()));
            return Err(msg);
        }

        let audio_client: IAudioClient = activated
            .ok_or_else(|| "Process-Loopback returned null interface".to_string())?
            .cast()
            .map_err(|e| {
                let msg = format!("IAudioClient cast failed: {e}");
                let _ = ready_tx.send(Err(msg.clone()));
                msg
            })?;

        // Explicit 16 kHz mono Int16 PCM + AUTOCONVERTPCM (GetMixFormat is unsupported on virtual loopback)
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: CAPTURE_SAMPLE_RATE,
            nAvgBytesPerSec: CAPTURE_SAMPLE_RATE * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };

        let flags = AUDCLNT_STREAMFLAGS_LOOPBACK
            | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
            | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;

        audio_client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                flags,
                10_000_000, // 1s buffer (100-ns units)
                0,
                &format,
                None,
            )
            .map_err(|e| {
                let msg = format!("IAudioClient::Initialize failed: {e}");
                let _ = ready_tx.send(Err(msg.clone()));
                msg
            })?;

        let capture_client: IAudioCaptureClient = audio_client
            .GetService()
            .map_err(|e| {
                let msg = format!("GetService<IAudioCaptureClient> failed: {e}");
                let _ = ready_tx.send(Err(msg.clone()));
                msg
            })?;

        audio_client.Start().map_err(|e| {
            let msg = format!("IAudioClient::Start failed: {e}");
            let _ = ready_tx.send(Err(msg.clone()));
            msg
        })?;

        let _ = ready_tx.send(Ok(()));

        let mut acc: Vec<i16> = Vec::with_capacity(CHUNK_SAMPLES_100MS * 2);
        let mut bytes_buf: Vec<u8> = Vec::with_capacity(CHUNK_SAMPLES_100MS * 2);

        while running.load(Ordering::Relaxed) {
            thread::sleep(std::time::Duration::from_millis(12));
            loop {
                let next_len = match capture_client.GetNextPacketSize() {
                    Ok(n) => n,
                    Err(_) => break,
                };
                if next_len == 0 {
                    break;
                }

                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut frames_read = 0u32;
                let mut buf_flags = 0u32;
                if capture_client
                    .GetBuffer(&mut data_ptr, &mut frames_read, &mut buf_flags, None, None)
                    .is_err()
                {
                    break;
                }

                let count = frames_read as usize;
                // AUDCLNT_BUFFERFLAGS_SILENT = 0x2
                if (buf_flags & 0x2) != 0 || data_ptr.is_null() {
                    acc.resize(acc.len() + count, 0);
                } else {
                    let slice = std::slice::from_raw_parts(data_ptr as *const c_void as *const i16, count);
                    acc.extend_from_slice(slice);
                }
                let _ = capture_client.ReleaseBuffer(frames_read);

                while acc.len() >= CHUNK_SAMPLES_100MS {
                    let mut chunk: Vec<i16> = acc.drain(..CHUNK_SAMPLES_100MS).collect();
                    let raw_rms = apply_adaptive_gain(&mut chunk);
                    let sent_rms = compute_rms_i16(&chunk);
                    bytes_buf.clear();
                    for s in &chunk {
                        bytes_buf.extend_from_slice(&s.to_le_bytes());
                    }
                    let _ = app.emit(
                        "darsvoice-pcm-frame",
                        PcmFramePayload {
                            pcm16k_base64: BASE64.encode(&bytes_buf),
                            rms: sent_rms,
                            raw_rms,
                            samples: chunk.len(),
                        },
                    );
                }
            }
        }

        let _ = audio_client.Stop();
        Ok(())
    }
}

#[cfg(windows)]
fn run_wasapi_process_loopback(
    target_pid: u32,
    running: Arc<AtomicBool>,
    app: AppHandle,
    ready_tx: std::sync::mpsc::Sender<Result<(), String>>,
) -> Result<(), String> {
    win_loopback::run_loopback(target_pid, running, app, ready_tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adaptive_gain_lifts_quiet_speech_without_boosting_silence() {
        let mut silent = vec![0i16; 1600];
        let raw_s = apply_adaptive_gain(&mut silent);
        assert_eq!(raw_s, 0.0);
        assert_eq!(compute_rms_i16(&silent), 0.0);

        let mut quiet: Vec<i16> = (0..1600)
            .map(|i| ((i as f32 * 0.1).sin() * 600.0) as i16)
            .collect();
        let before = compute_rms_i16(&quiet);
        apply_adaptive_gain(&mut quiet);
        let after = compute_rms_i16(&quiet);
        assert!(after > before * 2.5, "expected gain boost: {before} -> {after}");
        assert!(after < 0.25, "must stay well below clipping: {after}");
    }
}
