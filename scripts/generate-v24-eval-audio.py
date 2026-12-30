"""
Generates legal, reproducible v2.4 evaluation audio samples under test-artifacts/v24_corpus/
using locally installed permissive open-weight male voices (.venv-tts) and ffmpeg acoustic
transforms (speed scaling + 14 dB SNR pink ambient noise + 16 kHz mono Int16 standardization).
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER_DIR = ROOT / "server"
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import importlib.util

spec = importlib.util.spec_from_file_location("tts_worker", SERVER_DIR / "tts-worker.py")
tts_worker = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(tts_worker)

OUT_DIR = ROOT / "test-artifacts" / "v24_corpus"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def to_16k_mono(src: Path, dst: Path, *, noise_amp: float = 0.0) -> None:
    if noise_amp > 0:
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(src),
            "-f", "lavfi", "-i", f"anoisesrc=color=pink:amplitude={noise_amp}:sample_rate=16000",
            "-filter_complex", "[0:a]aresample=16000,pan=mono|c0=c0[s];[s][1:a]amix=inputs=2:duration=first:weights='1 1'[out]",
            "-map", "[out]", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(dst),
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(src),
            "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(dst),
        ]
    subprocess.run(cmd, check=True)


JOBS = [
    ("bn_01_clear_slow", "piper_bn_spk0", 0.85, 0.0,
     "জ্ঞান অর্জন করা প্রত্যেক মুসলমানের ওপর ফরয। আমরা যখন ধৈর্য ধরে কুরআন ও সুন্নাহ শিখি, তখন আমাদের জীবন ও চরিত্র সুন্দর হয়।"),
    ("bn_02_conversational", "piper_bn_spk0", 1.0, 0.0,
     "আসলে দেখুন, মানে অনেক সময় আমরা দ্রুত কথা বলার কারণে মূল বিষয়টি বুঝি না। তাই শান্তভাবে ধীরে ধীরে শোনা খুব দরকার।"),
    ("bn_03_fast_numbers", "piper_bn_spk1", 1.22, 0.0,
     "২০২৬ সালের ১২ নম্বর অধ্যায়ে আমরা তিনটি শর্ত আলোচনা করেছি, এবং পরীক্ষায় ৯৫ শতাংশ নির্ভুলতা পাওয়া গেছে।"),
    ("bn_04_noisy_hall", "piper_bn_spk0", 1.0, 0.032,
     "সত্যিকারের ইবাদত একমাত্র আল্লাহর জন্য হতে হবে। তাঁর সাথে কোনো শরীক নেই এবং কোনো ধরনের শিরক গ্রহণযোগ্য নয়।"),
    ("bn_05_code_switching", "libra_bn_omar", 1.0, 0.0,
     "ঢাকা থেকে আমাদের লাইভ স্ট্রিমে API latency কমাতে caching এবং WebSocket ব্যবহার করা হয়েছে, যাতে তাওহীদ বিষয়ক আলোচনা পরিষ্কারভাবে শোনা যায়।"),
    ("bn_06a_longform_c1", "piper_bn_spk0", 1.0, 0.0,
     "কিতাবুত তাওহীদের এই অধ্যায়ে শাইখুল ইসলাম ইবনু তাইমিয়্যাহ ব্যাখ্যা করেছেন যে আকীদা ও তাওহীদ হলো দ্বীনের মূল ভিত্তি।"),
    ("bn_06b_longform_c2", "piper_bn_spk1", 1.0, 0.0,
     "তাওহীদ হলো দ্বীনের মূল ভিত্তি। তাই একজন শিক্ষার্থীর জন্য প্রতিদিন তা রক্ষা করা এবং শিরক থেকে বেঁচে থাকা ওয়াজিব।"),
    ("en_01_clear_slow", "kokoro_en_george", 0.85, 0.0,
     "Seeking beneficial knowledge is a duty upon every Muslim. When we learn patiently with sincerity, our hearts and character grow stronger."),
    ("en_02_conversational", "kokoro_en_michael", 1.0, 0.0,
     "Look, honestly, most people miss the key idea when a speaker rushes through complex details. Taking a calm pause makes every sentence easier to follow."),
    ("en_03_fast_technical", "kokoro_en_george", 1.24, 0.0,
     "In 2026 our Dhaka team streamed 16 kHz audio over WebSocket and returned 24 kHz voice output with 95% reliability."),
    ("en_04_noisy_islamic", "kokoro_en_george", 1.0, 0.032,
     "In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqidah, and the Sunnah, citing Ibn Taymiyyah."),
    ("en_05a_longform_c1", "kokoro_en_george", 1.0, 0.0,
     "The primary rule in worship is that it is strictly an obligation upon the servant to single out Allah alone without any partner."),
    ("en_05b_longform_c2", "kokoro_en_michael", 1.0, 0.0,
     "And because of this obligation, scholars always verify the chain of narration of a hadith before using it as proof in matters of creed."),
]


def main() -> None:
    manifest = []
    for sample_id, voice_id, speed, noise_amp, text in JOBS:
        dst = OUT_DIR / f"{sample_id}.wav"
        raw_tmp = OUT_DIR / f"_{sample_id}_raw.wav"
        print(f"Generating {sample_id} ({voice_id}, speed={speed}, noise={noise_amp})...", flush=True)
        try:
            rec = tts_worker.synthesize_to_wav(voice_id, text, raw_tmp, speed=speed)
            to_16k_mono(raw_tmp, dst, noise_amp=noise_amp)
            raw_tmp.unlink(missing_ok=True)
            manifest.append({"id": sample_id, "voice_id": voice_id, "speed": speed, "noise_amp": noise_amp, "dur_sec": rec["duration_sec"]})
            print(f"  OK -> {dst.name} ({rec['duration_sec']}s)", flush=True)
        except Exception as exc:
            raw_tmp.unlink(missing_ok=True)
            print(f"  WARN {sample_id} failed ({exc}); retrying with piper_bn_spk0 fallback", flush=True)
            if voice_id.startswith("libra_bn"):
                rec = tts_worker.synthesize_to_wav("piper_bn_spk0", text, raw_tmp, speed=speed)
                to_16k_mono(raw_tmp, dst, noise_amp=noise_amp)
                raw_tmp.unlink(missing_ok=True)
                manifest.append({"id": sample_id, "voice_id": "piper_bn_spk0_fallback", "speed": speed, "noise_amp": noise_amp, "dur_sec": rec["duration_sec"]})
            else:
                raise
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Done: {len(manifest)} corpus WAVs created in {OUT_DIR}")


if __name__ == "__main__":
    main()
