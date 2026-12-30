"""
DarsVoice V1 — Multi-Engine Local CPU TTS Worker (100% Permissive Licenses, $0).

Supports:
  1. `libra` (`Ekam/Libra-TTS`, Apache-2.0, ONNX Runtime CPU, 16 langs incl. EN & BN,
     voices: bob, omar, jon, sofia, aliya, nina; calm/documentary styles).
  2. `kokoro` (`hexgrad/Kokoro-82M`, Apache-2.0, kokoro-onnx CPU, mature EN narration:
     am_michael, bm_george, af_heart, bf_emma).
  3. `piper` (`rhasspy/piper-voices`, MIT engine:
     en_US-joe-medium [CC0 Public Domain] and bn_BD-google-medium [CC BY-SA 4.0 + CMU]).

All inputs pass through DarsVoice's Islamic Pronunciation Engine (`research/pronunciation_engine.py`)
and gentle peak/fade post-processing so long-form audio has zero clipping or abrupt clicks.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
import urllib.request
import wave
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
RESEARCH_DIR = ROOT_DIR / "research"
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from pronunciation_engine import normalize_for_tts

CACHE_DIR = ROOT_DIR / "data" / "tts-models"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Verified permissive male-only voice catalog (Zero female or NC-restricted voices!)
VOICE_CATALOG: list[dict[str, Any]] = [
    {
        "id": "libra_en_bob",
        "engine": "libra",
        "lang": "en",
        "voice": "bob",
        "style": "documentary",
        "gender": "male",
        "label": "Bob — Calm Documentary Male (Libra TTS)",
        "license": "Apache-2.0",
        "sample_rate": 24000,
    },
    {
        "id": "libra_en_omar",
        "engine": "libra",
        "lang": "en",
        "voice": "omar",
        "style": "calm",
        "gender": "male",
        "label": "Omar — Warm Scholarly Male (Libra TTS)",
        "license": "Apache-2.0",
        "sample_rate": 24000,
    },
    {
        "id": "kokoro_en_george",
        "engine": "kokoro",
        "lang": "en",
        "voice": "bm_george",
        "gender": "male",
        "label": "George — Mature Documentary Male (Kokoro-82M)",
        "license": "Apache-2.0",
        "sample_rate": 24000,
    },
    {
        "id": "kokoro_en_michael",
        "engine": "kokoro",
        "lang": "en",
        "voice": "am_michael",
        "gender": "male",
        "label": "Michael — Warm Educational Male (Kokoro-82M)",
        "license": "Apache-2.0",
        "sample_rate": 24000,
    },
    {
        "id": "piper_en_joe",
        "engine": "piper",
        "lang": "en",
        "voice": "en/en_US/joe/medium/en_US-joe-medium.onnx",
        "speaker_id": None,
        "gender": "male",
        "label": "Joe — Lightweight Fast Male (Piper CC0)",
        "license": "MIT engine + CC0 Public Domain voice",
        "sample_rate": 22050,
    },
    {
        "id": "libra_bn_omar",
        "engine": "libra",
        "lang": "bn",
        "voice": "omar",
        "style": "calm",
        "gender": "male",
        "label": "Omar — Natural Male Bangla (Libra TTS)",
        "license": "Apache-2.0",
        "sample_rate": 24000,
    },
    {
        "id": "piper_bn_spk0",
        "engine": "piper",
        "lang": "bn",
        "voice": "bn/bn_BD/google/medium/bn_BD-google-medium.onnx",
        "speaker_id": 0,
        "gender": "male",
        "label": "Bangla Narrator 1 — Fast Male (Piper bn_BD)",
        "license": "MIT engine + CC BY-SA 4.0 & CMU Permissive",
        "sample_rate": 22050,
    },
    {
        "id": "piper_bn_spk1",
        "engine": "piper",
        "lang": "bn",
        "voice": "bn/bn_BD/google/medium/bn_BD-google-medium.onnx",
        "speaker_id": 1,
        "gender": "male",
        "label": "Bangla Narrator 2 — Deep Male (Piper bn_BD)",
        "license": "MIT engine + CC BY-SA 4.0 & CMU Permissive",
        "sample_rate": 22050,
    },
]

VOICE_BY_ID = {v["id"]: v for v in VOICE_CATALOG}

# In-process singleton caches when run in daemon / persistent stdio mode
_LIBRA_INSTANCE = None
_KOKORO_INSTANCE = None
_PIPER_CACHE: dict[str, Any] = {}


def trim_dead_silence(samples: Any, sr: int, threshold: float = 0.0025, pad_ms: float = 30.0) -> Any:
    """Trims unnatural leading/trailing silence while retaining a gentle pad so breaths stay intact."""
    import numpy as np

    arr = np.asarray(samples, dtype=np.float32).squeeze()
    if arr.size == 0:
        return arr
    active = np.where(np.abs(arr) >= threshold)[0]
    if active.size == 0:
        return arr
    pad = int(sr * (pad_ms / 1000.0))
    start = max(0, int(active[0]) - pad)
    end = min(arr.size, int(active[-1]) + pad + 1)
    return arr[start:end]


def split_prosody_clauses(text: str, max_len: int = 240) -> list[str]:
    """Splits multi-sentence passages on natural boundaries so TTS inserts calm pauses."""
    import re

    clean = (text or "").strip()
    if len(clean) <= max_len:
        return [clean] if clean else []
    parts = [p.strip() for p in re.split(r"(?<=[।.!?])\s+", clean) if p.strip()]
    out: list[str] = []
    cur = ""
    for p in parts:
        if not cur:
            cur = p
        elif len(cur) + 1 + len(p) <= max_len:
            cur = f"{cur} {p}"
        else:
            out.append(cur)
            cur = p
    if cur:
        out.append(cur)
    return out


def polish_waveform(samples: Any, sr: int, target_peak_db: float = -1.5, fade_ms: float = 12.0) -> Any:
    """Applies DC removal, dead-silence trim, soft peak normalization, and smooth cosine edge fades."""
    import numpy as np

    arr = np.asarray(samples, dtype=np.float32).squeeze()
    if arr.size == 0:
        return arr
    # Remove DC offset
    arr = arr - float(np.mean(arr))
    arr = trim_dead_silence(arr, sr)
    peak = float(np.max(np.abs(arr)))
    target_amp = 10.0 ** (target_peak_db / 20.0)
    if peak > 1e-5:
        gain = min(target_amp / peak, 3.0)
        arr = arr * gain
    arr = np.clip(arr, -0.98, 0.98)
    fade_n = min(int(sr * (fade_ms / 1000.0)), arr.size // 4)
    if fade_n > 1:
        ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fade_n, dtype=np.float32)))
        arr[:fade_n] *= ramp
        arr[-fade_n:] *= ramp[::-1]
    return arr


def audio_metrics(samples: Any, sr: int) -> dict[str, Any]:
    import numpy as np

    arr = np.asarray(samples, dtype=np.float32).squeeze()
    dur = float(arr.size) / float(max(1, sr))
    rms = float(np.sqrt(np.mean(arr ** 2))) if arr.size else 0.0
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    clipped = int(np.sum(np.abs(arr) >= 0.995)) if arr.size else 0
    return {
        "sample_rate_hz": sr,
        "duration_sec": round(dur, 3),
        "rms_dbfs": round(20.0 * math.log10(max(rms, 1e-9)), 2),
        "peak_dbfs": round(20.0 * math.log10(max(peak, 1e-9)), 2),
        "clipped_samples": clipped,
    }


def _ensure_kokoro_assets() -> tuple[Path, Path]:
    kdir = CACHE_DIR / "kokoro-onnx"
    kdir.mkdir(parents=True, exist_ok=True)
    onnx_p = kdir / "kokoro-v1.0.onnx"
    voices_p = kdir / "voices-v1.0.bin"
    base_url = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
    for p, fname in ((onnx_p, "kokoro-v1.0.onnx"), (voices_p, "voices-v1.0.bin")):
        if not p.exists() or p.stat().st_size < 1000:
            req = urllib.request.Request(f"{base_url}/{fname}", headers={"User-Agent": "DarsVoice/1.0"})
            with urllib.request.urlopen(req, timeout=120) as r, open(p, "wb") as fp:
                while True:
                    chunk = r.read(1024 * 256)
                    if not chunk:
                        break
                    fp.write(chunk)
    return onnx_p, voices_p


def synthesize_to_wav(
    voice_id: str,
    text: str,
    out_wav: Path,
    *,
    speed: float = 1.0,
    style: str | None = None,
    apply_pronunciation_norm: bool = True,
) -> dict[str, Any]:
    global _LIBRA_INSTANCE, _KOKORO_INSTANCE
    import numpy as np
    import soundfile as sf

    if voice_id not in VOICE_BY_ID:
        raise ValueError(f"Unknown voice_id '{voice_id}'. Available: {list(VOICE_BY_ID)}")
    spec = VOICE_BY_ID[voice_id]
    engine = spec["engine"]
    lang = spec["lang"]
    speed = max(0.7, min(1.4, float(speed)))

    # Apply Islamic Pronunciation Engine (Engine-appropriate rules!)
    if apply_pronunciation_norm:
        if engine == "libra":
            norm_info = (
                normalize_for_tts(text, lang="bn", engine="piper")
                if lang == "bn"
                else {"original_text": text, "tts_text": text.replace("Tawheed", "Taw-heed"), "applied_rules": ["Libra natural multilingual EN/BN"]}
            )
        elif engine == "kokoro":
            # Avoid Piper's 'Soo-nah' spelling which non-rhotic British Kokoro reads as 'sooner'.
            # Use clean natural Islamic spellings tuned directly for kokoro-onnx phonemization.
            cleaned = (
                text.replace("Allah's", "Allaah's")
                .replace("Allah’s", "Allaah’s")
                .replace("Al-Islam", "al-Islaam")
                .replace("al-Islam", "al-Islaam")
                .replace("Tawheed", "Taw-heed")
                .replace("Aqidah", "Aqeedah")
                .replace("Ibn Taymiyyah", "Ibn Tay-miyyah")
            )
            norm_info = {"original_text": text, "tts_text": cleaned, "applied_rules": ["Kokoro natural Islamic EN lexicon"]}
        else:
            norm_info = normalize_for_tts(text, lang=lang, engine="piper")
        tts_text = norm_info["tts_text"]
    else:
        norm_info = {"original_text": text, "tts_text": text, "applied_rules": []}
        tts_text = text

    out_wav.parent.mkdir(parents=True, exist_ok=True)
    t_load = 0.0

    if engine == "libra":
        from libra_tts import LibraTTS

        if _LIBRA_INSTANCE is None:
            tl0 = time.perf_counter()
            _LIBRA_INSTANCE = LibraTTS()
            t_load = time.perf_counter() - tl0
        t0 = time.perf_counter()
        pace = "slow" if speed <= 0.9 else ("fast" if speed >= 1.15 else None)
        use_style = style or spec.get("style", "calm")
        kwargs: dict[str, Any] = {"voice": spec["voice"], "lang": lang}
        if use_style:
            kwargs["style"] = use_style
        if pace:
            kwargs["pace"] = pace
        try:
            audio = _LIBRA_INSTANCE.synthesize(tts_text, **kwargs)
        except TypeError:
            # Fallback if optional style/pace kwarg differs
            audio = _LIBRA_INSTANCE.synthesize(tts_text, voice=spec["voice"])
        synth_sec = time.perf_counter() - t0
        sr = int(getattr(_LIBRA_INSTANCE, "sample_rate", spec["sample_rate"]))
        arr = polish_waveform(audio, sr)
        sf.write(str(out_wav), arr, sr, subtype="PCM_16")

    elif engine == "kokoro":
        from kokoro_onnx import Kokoro

        if _KOKORO_INSTANCE is None:
            tl0 = time.perf_counter()
            onnx_p, voices_p = _ensure_kokoro_assets()
            _KOKORO_INSTANCE = Kokoro(str(onnx_p), str(voices_p))
            t_load = time.perf_counter() - tl0
        t0 = time.perf_counter()
        lang_tag = "en-gb" if spec["voice"].startswith("b") else "en-us"
        samples, sr = _KOKORO_INSTANCE.create(tts_text, voice=spec["voice"], speed=speed, lang=lang_tag)
        synth_sec = time.perf_counter() - t0
        arr = polish_waveform(samples, sr)
        sf.write(str(out_wav), arr, sr, subtype="PCM_16")

    elif engine == "piper":
        from huggingface_hub import hf_hub_download
        from piper.voice import PiperVoice

        rel = spec["voice"]
        if rel not in _PIPER_CACHE:
            tl0 = time.perf_counter()
            onnx_p = hf_hub_download("rhasspy/piper-voices", rel)
            cfg_p = hf_hub_download("rhasspy/piper-voices", rel + ".json")
            _PIPER_CACHE[rel] = PiperVoice.load(onnx_p, config_path=cfg_p, use_cuda=False)
            t_load = time.perf_counter() - tl0
        voice = _PIPER_CACHE[rel]
        clauses = split_prosody_clauses(tts_text, max_len=240)
        sr = int(getattr(voice.config, "sample_rate", spec["sample_rate"]))
        segments: list[Any] = []
        t0 = time.perf_counter()
        from piper.config import SynthesisConfig

        syn_cfg = SynthesisConfig(
            speaker_id=spec.get("speaker_id"),
            length_scale=round(1.0 / speed, 3),
        )
        for ci, clause in enumerate(clauses):
            tmp_wav = out_wav.with_suffix(f".c{ci}.raw.wav")
            with wave.open(str(tmp_wav), "wb") as wf:
                try:
                    voice.synthesize_wav(clause, wf, syn_config=syn_cfg)
                except Exception:
                    voice.synthesize_wav(clause, wf)
            raw_seg, sr = sf.read(str(tmp_wav), dtype="float32")
            try:
                tmp_wav.unlink()
            except Exception:
                pass
            seg_arr = trim_dead_silence(np.asarray(raw_seg, dtype=np.float32).squeeze(), sr, pad_ms=25.0)
            if seg_arr.size > 0:
                segments.append(seg_arr)
                if ci < len(clauses) - 1:
                    segments.append(np.zeros(int(sr * 0.16), dtype=np.float32))
        synth_sec = time.perf_counter() - t0
        merged = np.concatenate(segments) if segments else np.zeros(0, dtype=np.float32)
        arr = polish_waveform(merged, sr)
        sf.write(str(out_wav), arr, sr, subtype="PCM_16")

    else:
        raise ValueError(f"Unsupported engine: {engine}")

    stats = audio_metrics(arr, sr)
    rtf = synth_sec / max(0.01, stats["duration_sec"])
    return {
        "voice_id": voice_id,
        "engine": engine,
        "lang": lang,
        "label": spec["label"],
        "license": spec["license"],
        "tts_text": tts_text,
        "applied_rules": norm_info.get("applied_rules", []),
        "load_sec": round(t_load, 3),
        "cpu_synth_sec": round(synth_sec, 3),
        "rtf": round(rtf, 4),
        "wav_path": str(out_wav),
        **stats,
    }


def run_v1_voice_benchmark() -> None:
    out_dir = ROOT_DIR / "test-artifacts" / "v1_tts_audit"
    out_dir.mkdir(parents=True, exist_ok=True)

    en_sentence = (
        "In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, "
        "Shirk, Aqidah, and the Sunnah of the Prophet, may Allah's peace and blessings be upon him, "
        "citing Shaykh al-Islam Ibn Taymiyyah and the methodology of the Salaf."
    )
    bn_sentence = (
        "কিতাবুত তাওহীদের এই দারসে শাইখ আব্দুর রাজ্জাক আল-বদর তাওহীদ, শিরক, আকীদাহ এবং "
        "নবী সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের সুন্নাহ সম্পর্কে সালাফে সালিহীনের মানহাজ ব্যাখ্যা করেছেন।"
    )

    targets = [
        ("libra_en_bob", en_sentence),
        ("libra_en_omar", en_sentence),
        ("kokoro_en_george", en_sentence),
        ("kokoro_en_michael", en_sentence),
        ("piper_en_joe", en_sentence),
        ("libra_bn_omar", bn_sentence),
        ("piper_bn_spk0", bn_sentence),
    ]

    results = []
    for vid, sentence in targets:
        print(f"Synthesizing {vid}...", flush=True)
        try:
            rec = synthesize_to_wav(vid, sentence, out_dir / f"v1_audit_{vid}.wav")
            rec["status"] = "ok"
            print(f"  OK: {rec['cpu_synth_sec']}s synth / {rec['duration_sec']}s audio (RTF={rec['rtf']}, RMS={rec['rms_dbfs']} dBFS)", flush=True)
        except Exception as exc:
            rec = {"voice_id": vid, "status": "error", "error": f"{type(exc).__name__}: {exc}"}
            print(f"  ERR: {rec['error']}", flush=True)
        results.append(rec)

    summary_path = out_dir / "v1_local_tts_benchmark.json"
    summary_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Saved V1 local TTS benchmark:", summary_path)


def run_daemon_loop() -> None:
    """Persistent stdio JSONL loop keeping ONNX models warm in RAM across chunks."""
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("cmd") == "quit":
                sys.stdout.write(json.dumps({"id": req_id, "ok": True, "bye": True}) + "\n")
                sys.stdout.flush()
                return
            rec = synthesize_to_wav(
                req["voice"],
                req["text"],
                Path(req["out"]),
                speed=float(req.get("speed", 1.0)),
                style=req.get("style") or None,
            )
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": rec}, ensure_ascii=False) + "\n")
            sys.stdout.flush()
        except Exception as exc:
            sys.stdout.write(json.dumps({"id": req_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False) + "\n")
            sys.stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="DarsVoice V1/V2.4 Local CPU TTS Worker")
    parser.add_argument("--daemon", action="store_true")
    parser.add_argument("--list-voices", action="store_true")
    parser.add_argument("--benchmark", action="store_true")
    parser.add_argument("--voice", default="kokoro_en_george")
    parser.add_argument("--text", default="")
    parser.add_argument("--out", default="")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--style", default="")
    args = parser.parse_args()

    if args.daemon:
        run_daemon_loop()
        return
    if args.list_voices:
        print(json.dumps(VOICE_CATALOG, indent=2, ensure_ascii=False))
        return
    if args.benchmark:
        run_v1_voice_benchmark()
        return
    if not args.text or not args.out:
        raise SystemExit("Provide --text and --out, or --benchmark / --list-voices.")

    rec = synthesize_to_wav(args.voice, args.text, Path(args.out), speed=args.speed, style=args.style or None)
    print(json.dumps(rec, ensure_ascii=False))


if __name__ == "__main__":
    main()
