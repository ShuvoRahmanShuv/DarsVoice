"""
Generates DarsVoice V1.1 verified, license-clean Demo Library & Voice Studio WAV tracks
using the local `.venv-tts` open-weight runtime (Kokoro-82M, Libra-TTS, Piper).
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "demo"
VOICES_DIR = OUT_DIR / "voices"
OUT_DIR.mkdir(parents=True, exist_ok=True)
VOICES_DIR.mkdir(parents=True, exist_ok=True)

spec = importlib.util.spec_from_file_location("tts_worker", ROOT / "server" / "tts-worker.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

EN_DEMO = (
    "All praise is due to Allah, Lord of the worlds, and may peace and blessings be upon our Prophet Muhammad, "
    "his family, and all of his companions. To proceed: The greatest thing Allah has commanded is Tawheed, "
    "which is singling out Allah Almighty in worship. Allah Almighty says in His Noble Book: "
    "And I did not create the jinn and mankind except to worship Me. And the greatest thing Allah has forbidden is Shirk, "
    "which is calling upon others alongside Him. This has been explained clearly by the people of knowledge from the righteous Salaf, "
    "among them Imam al-Bukhari, Imam Ahmad ibn Hanbal, and Shaykh al-Islam Ibn Taymiyyah, may Allah have mercy on them."
)

BN_DEMO = (
    "সকল প্রশংসা জগতসমূহের প্রতিপালক আল্লাহর জন্য, এবং শান্তি ও বরকত বর্ষিত হোক আমাদের নবী মুহাম্মদ সাল্লাল্লাহু আলাইহি ওয়াসাল্লাম, "
    "তাঁর পরিবারবর্গ এবং তাঁর সকল সাহাবীর ওপর। অতঃপর, আল্লাহ যে সবচেয়ে মহান বিষয়ের আদেশ দিয়েছেন তা হলো তাওহীদ, "
    "আর তা হলো একমাত্র আল্লাহ তাআলার জন্য ইবাদতকে একনিষ্ঠ করা। আল্লাহ তাআলা তাঁর মহাগ্রন্থে বলেছেন: "
    "আর আমি জিন ও মানুষকে কেবল আমার ইবাদত করার জন্যই সৃষ্টি করেছি। আর আল্লাহ যা থেকে সবচেয়ে বেশি নিষেধ করেছেন তা হলো শিরক, "
    "আর তা হলো তাঁর সাথে অন্য কাউকে ডাকা। সালাফে সালিহীনের আলেমগণ এটি স্পষ্টভাবে ব্যাখ্যা করেছেন, "
    "তাঁদের মধ্যে রয়েছেন ইমাম বুখারী, ইমাম আহমাদ ইবনু হাম্বল এবং শাইখুল ইসলাম ইবনু তাইমিয়্যাহ, আল্লাহ তাঁদের প্রতি রহম করুন।"
)

EN_EMMA_SHORT = (
    "Allah Almighty says: And I did not create the jinn and mankind except to worship Me. "
    "Shaykh al-Islam Ibn Taymiyyah explained Tawheed, Shirk, and the Sunnah of the Salaf."
)

BN_SPK1_SHORT = (
    "শাইখুল ইসলাম ইবনু তাইমিয়্যাহ এবং ইমাম বুখারী সালাফে সালিহীনের মানহাজ অনুযায়ী সহীহ হাদীস ও তাফসীর অনুসরণ করেছেন।"
)

JOBS = [
    ("piper_bn_spk0", BN_DEMO, OUT_DIR / "demo_bn_piper_spk0.wav", None),
    ("piper_bn_spk1", BN_SPK1_SHORT, VOICES_DIR / "piper_bn_spk1.wav", None),
    ("kokoro_en_george", EN_DEMO, OUT_DIR / "demo_en_kokoro_george.wav", None),
    ("libra_bn_omar", BN_DEMO, OUT_DIR / "demo_bn_libra_omar.wav", "calm"),
]


def main() -> None:
    results = []
    for vid, text, dst, style in JOBS:
        print(f"Generating {dst.name} ({vid})...", flush=True)
        rec = mod.synthesize_to_wav(vid, text, dst, style=style)
        print(
            f"  DONE {dst.name}: {rec['duration_sec']}s in {rec['cpu_synth_sec']}s (RTF={rec['rtf']})",
            flush=True,
        )
        results.append(rec)

    manifest_path = OUT_DIR / "demo_manifest_metrics.json"
    manifest_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print("ALL_DEMO_WAVS_COMPLETE", flush=True)


if __name__ == "__main__":
    main()
