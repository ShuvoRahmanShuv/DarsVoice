use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

/// Host-process audio playback controller using `cpal` (WASAPI on Windows 11).
///
/// Playing translated speech strictly inside `DarsVoice.exe` guarantees it is
/// OUTSIDE the captured `msedgewebview2.exe` process tree, eliminating echo
/// and self-capture feedback without relying on software ducking tricks.
pub struct PlaybackController {
    queue: Arc<Mutex<VecDeque<f32>>>,
    volume_bits: Arc<AtomicU32>,
    out_rate: Arc<AtomicU32>,
    stream: Mutex<Option<Stream>>,
}

unsafe impl Send for PlaybackController {}
unsafe impl Sync for PlaybackController {}

impl PlaybackController {
    pub fn new() -> Self {
        Self {
            queue: Arc::new(Mutex::new(VecDeque::with_capacity(48000 * 4))),
            volume_bits: Arc::new(AtomicU32::new(1.0_f32.to_bits())),
            out_rate: Arc::new(AtomicU32::new(48000)),
            stream: Mutex::new(None),
        }
    }

    pub fn set_volume(&self, vol: f32) {
        let clamped = vol.clamp(0.0, 1.0);
        self.volume_bits.store(clamped.to_bits(), Ordering::Relaxed);
    }

    pub fn flush(&self) {
        if let Ok(mut q) = self.queue.lock() {
            q.clear();
        }
    }

    fn ensure_stream(&self) -> Result<(), String> {
        let mut guard = self
            .stream
            .lock()
            .map_err(|_| "Playback stream lock poisoned".to_string())?;
        if guard.is_some() {
            return Ok(());
        }

        let host = cpal::default_host();
        let device = host
            .default_output_device()
            .ok_or_else(|| "No default audio output device found.".to_string())?;
        let supported = device
            .default_output_config()
            .map_err(|e| format!("Failed to read default output config: {e}"))?;

        let sample_rate = supported.sample_rate().0;
        let channels = supported.channels() as usize;
        self.out_rate.store(sample_rate, Ordering::Relaxed);

        let queue = Arc::clone(&self.queue);
        let volume_bits = Arc::clone(&self.volume_bits);
        let config: StreamConfig = supported.into();

        let stream = match supported_format_from_config(&device) {
            SampleFormat::F32 => device.build_output_stream(
                &config,
                move |data: &mut [f32], _| {
                    fill_output_f32(data, channels, &queue, &volume_bits);
                },
                |err| eprintln!("DarsVoice cpal output error: {err}"),
                None,
            ),
            SampleFormat::I16 => device.build_output_stream(
                &config,
                move |data: &mut [i16], _| {
                    let vol = f32::from_bits(volume_bits.load(Ordering::Relaxed));
                    let mut q = match queue.lock() {
                        Ok(g) => g,
                        Err(_) => {
                            data.fill(0);
                            return;
                        }
                    };
                    for frame in data.chunks_mut(channels) {
                        let s = q.pop_front().unwrap_or(0.0) * vol;
                        let v = (s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
                        for ch in frame.iter_mut() {
                            *ch = v;
                        }
                    }
                },
                |err| eprintln!("DarsVoice cpal output error: {err}"),
                None,
            ),
            _ => {
                return Err("Unsupported default output sample format (expected F32 or I16).".into())
            }
        }
        .map_err(|e| format!("Failed to build output stream: {e}"))?;

        stream
            .play()
            .map_err(|e| format!("Failed to start output stream: {e}"))?;
        *guard = Some(stream);
        Ok(())
    }

    pub fn push_pcm16_base64(&self, b64: &str, source_rate: u32) -> Result<(), String> {
        self.ensure_stream()?;
        let bytes = BASE64
            .decode(b64.trim())
            .map_err(|e| format!("Invalid PCM base64: {e}"))?;
        let src_rate = source_rate.max(8000);
        let dst_rate = self.out_rate.load(Ordering::Relaxed).max(8000);

        let src_samples = decode_i16le_to_f32(&bytes);
        let resampled = linear_resample(&src_samples, src_rate, dst_rate);

        let mut q = self
            .queue
            .lock()
            .map_err(|_| "Playback queue lock poisoned".to_string())?;
        // Keep queue bounded (~8s max) to prevent runaway lag
        let max_len = (dst_rate as usize) * 8;
        if q.len() + resampled.len() > max_len {
            let overflow = (q.len() + resampled.len()).saturating_sub(max_len);
            for _ in 0..overflow {
                q.pop_front();
            }
        }
        q.extend(resampled);
        Ok(())
    }
}

fn supported_format_from_config(device: &cpal::Device) -> SampleFormat {
    device
        .default_output_config()
        .map(|c| c.sample_format())
        .unwrap_or(SampleFormat::F32)
}

fn fill_output_f32(
    data: &mut [f32],
    channels: usize,
    queue: &Arc<Mutex<VecDeque<f32>>>,
    volume_bits: &Arc<AtomicU32>,
) {
    let vol = f32::from_bits(volume_bits.load(Ordering::Relaxed));
    let mut q = match queue.lock() {
        Ok(g) => g,
        Err(_) => {
            data.fill(0.0);
            return;
        }
    };
    for frame in data.chunks_mut(channels.max(1)) {
        let sample = q.pop_front().unwrap_or(0.0) * vol;
        for ch in frame.iter_mut() {
            *ch = sample;
        }
    }
}

pub fn decode_i16le_to_f32(bytes: &[u8]) -> Vec<f32> {
    let count = bytes.len() / 2;
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let s = i16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
        out.push(s as f32 / 32768.0);
    }
    out
}

pub fn linear_resample(input: &[f32], src_rate: u32, dst_rate: u32) -> Vec<f32> {
    if input.is_empty() || src_rate == dst_rate {
        return input.to_vec();
    }
    let ratio = dst_rate as f64 / src_rate as f64;
    let out_len = ((input.len() as f64) * ratio).round() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = i as f64 / ratio;
        let idx = pos.floor() as usize;
        let frac = (pos - idx as f64) as f32;
        let a = input[idx.min(input.len() - 1)];
        let b = input[(idx + 1).min(input.len() - 1)];
        out.push(a + (b - a) * frac);
    }
    out
}

pub fn list_output_devices() -> Vec<String> {
    let host = cpal::default_host();
    match host.output_devices() {
        Ok(devs) => devs
            .filter_map(|d| d.name().ok())
            .filter(|n| !n.is_empty())
            .collect(),
        Err(_) => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resample_24k_to_48k_doubles_length() {
        let src: Vec<f32> = (0..240).map(|i| (i as f32 / 240.0) * 0.5).collect();
        let out = linear_resample(&src, 24000, 48000);
        assert_eq!(out.len(), 480);
        assert!((out[240] - src[120]).abs() < 0.02);
    }

    #[test]
    fn decode_i16le_handles_odd_bytes_safely() {
        let bytes = [0x00u8, 0x40, 0xFF];
        let out = decode_i16le_to_f32(&bytes);
        assert_eq!(out.len(), 1);
        assert!((out[0] - 0.5).abs() < 0.001);
    }
}
