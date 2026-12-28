"""
Builds the reproducible, resumable Google Colab notebook:
  research/DarsVoice_AI_Lab.ipynb

Designed for T4 GPU (15 GB VRAM, 12.7 GB RAM — $0 Free Colab or Colab Pro),
with automatic Google Drive artifact sync, ephemeral HF model caching (never fills Drive),
strict sequential VRAM cleanup, CCU budget guard logging, and resumable JSON checkpoints.
"""

from __future__ import annotations

import json
from pathlib import Path

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
OUT_NOTEBOOK = RESEARCH_DIR / "DarsVoice_AI_Lab.ipynb"


def md_cell(text: str) -> dict:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": [line + "\n" for line in text.strip().splitlines()],
    }


def code_cell(code: str) -> dict:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [line + "\n" for line in code.strip().splitlines()],
    }


def build() -> dict:
    kb_glossary_preview = (ROOT_DIR / "knowledge-base" / "glossary.json").read_text(encoding="utf-8")
    kb_scholars_preview = (ROOT_DIR / "knowledge-base" / "scholars.json").read_text(encoding="utf-8")
    kb_books_preview = (ROOT_DIR / "knowledge-base" / "books.json").read_text(encoding="utf-8")
    kb_rules_preview = (ROOT_DIR / "knowledge-base" / "quran-hadith-rules.json").read_text(encoding="utf-8")
    dataset_json = (RESEARCH_DIR / "benchmark_dataset.json").read_text(encoding="utf-8")
    retriever_py = (RESEARCH_DIR / "kb_retriever.py").read_text(encoding="utf-8")
    metrics_py = (RESEARCH_DIR / "eval_metrics.py").read_text(encoding="utf-8")

    cells = [
        md_cell(
            """
# DarsVoice AI Lab — Open-Weight Islamic Lecture Translation Benchmark (Stage 2 + Stage 3)

**Mission:** Benchmark open-weight Arabic ASR, context-aware Arabic → English / Bengali translation (with Stage 2 Islamic Classical Knowledge Base retrieval), Meta SeamlessM4T v2 direct S2ST, and Bangladeshi Bengali / English TTS.

### Strict Compute & Policy Rules
- **Colab is for research only** — NEVER host a public server, tunnel (ngrok/cloudflared), or persistent worker here.
- **Budget guard:** Record available Compute Units (CCUs) before and after running. Never spend >25% of monthly CCUs; on Free Tier (`0 CCU`), use free `T4 GPU` (15 GB VRAM) only and disconnect immediately after Section 8 completes.
- **Model cache hygiene:** Keep multi-GB Hugging Face weights on ephemeral `/content/hf_cache` (never fill Google Drive); save only compact JSON reports and generated WAV benchmark artifacts to `MyDrive/DarsVoice_AI_Lab/`.
"""
        ),
        md_cell("## Section 0 — Hardware, GPU, RAM, Disk & CCU Budget Check"),
        code_cell(
            """
import json, os, platform, shutil, subprocess, sys, time
from pathlib import Path

WORK_DIR = Path("/content/darsvoice_lab")
HF_CACHE = Path("/content/hf_cache")
ART_DIR = WORK_DIR / "artifacts"
for p in (WORK_DIR, HF_CACHE, ART_DIR, WORK_DIR / "knowledge-base", WORK_DIR / "research"):
    p.mkdir(parents=True, exist_ok=True)

os.environ["HF_HOME"] = str(HF_CACHE)
os.environ["HUGGINGFACE_HUB_CACHE"] = str(HF_CACHE / "hub")
os.environ["TOKENIZERS_PARALLELISM"] = "false"

# Record CCUs manually observed in Colab Resources before starting (0.0 on Free T4)
CCU_BEFORE = 0.0
MAX_CCU_BUDGET_FRACTION = 0.25

import psutil, torch

gpu_info = None
if torch.cuda.is_available():
    props = torch.cuda.get_device_properties(0)
    gpu_info = {
        "name": props.name,
        "vram_gb": round(props.total_memory / (1024**3), 2),
        "compute_capability": f"{props.major}.{props.minor}",
        "cuda": torch.version.cuda,
    }
    print(subprocess.check_output(["nvidia-smi", "--query-gpu=name,memory.total,memory.free,driver_version", "--format=csv"]).decode())
else:
    print("WARNING: Running on CPU only! Switch Runtime -> Change runtime type -> T4 GPU for Sections 3-5.")

hw = {
    "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "platform": platform.platform(),
    "python": sys.version.split()[0],
    "cpu_count": os.cpu_count(),
    "ram_gb": round(psutil.virtual_memory().total / (1024**3), 2),
    "disk_free_gb": round(shutil.disk_usage("/content").free / (1024**3), 2),
    "gpu": gpu_info,
    "ccu_before": CCU_BEFORE,
}
print(json.dumps(hw, indent=2))
(ART_DIR / "hardware.json").write_text(json.dumps(hw, indent=2))
"""
        ),
        md_cell("## Section 1 — Optional Google Drive Persistence & Idempotent Dependencies"),
        code_cell(
            """
USE_DRIVE = False  # Set True interactively when running in your own browser to mirror artifacts to MyDrive/DarsVoice_AI_Lab
DRIVE_OUT = ART_DIR
if USE_DRIVE:
    from google.colab import drive
    drive.mount("/content/drive")
    DRIVE_OUT = Path("/content/drive/MyDrive/DarsVoice_AI_Lab")
    DRIVE_OUT.mkdir(parents=True, exist_ok=True)
    print("Drive artifact directory:", DRIVE_OUT)

DEPS_MARKER = WORK_DIR / ".deps_installed_v2"
if not DEPS_MARKER.exists():
    # transformers>=5.27.0 is required by CohereLabs/cohere-transcribe-2.0-nano
    subprocess.check_call([
        sys.executable, "-m", "pip", "install", "-q", "-U",
        "transformers[torch,audio]>=5.27.0",
        "accelerate>=1.0.0",
        "bitsandbytes>=0.45.0",
        "soundfile",
        "sentencepiece",
        "protobuf",
        "piper-tts",
        "huggingface_hub",
    ])
    DEPS_MARKER.write_text("ok")

import transformers, accelerate, bitsandbytes
print("torch:", torch.__version__, "| transformers:", transformers.__version__,
      "| accelerate:", accelerate.__version__, "| bitsandbytes:", bitsandbytes.__version__)
"""
        ),
        md_cell("## Section 2 — Bootstrap Stage 2 Islamic KB, Benchmark Dataset & Real Sheikh al-Badr Audio"),
        code_cell(
            f"""
import sys
from pathlib import Path

(WORK_DIR / "knowledge-base" / "glossary.json").write_text({json.dumps(kb_glossary_preview)}, encoding="utf-8")
(WORK_DIR / "knowledge-base" / "scholars.json").write_text({json.dumps(kb_scholars_preview)}, encoding="utf-8")
(WORK_DIR / "knowledge-base" / "books.json").write_text({json.dumps(kb_books_preview)}, encoding="utf-8")
(WORK_DIR / "knowledge-base" / "quran-hadith-rules.json").write_text({json.dumps(kb_rules_preview)}, encoding="utf-8")
(WORK_DIR / "research" / "benchmark_dataset.json").write_text({json.dumps(dataset_json)}, encoding="utf-8")
(WORK_DIR / "research" / "kb_retriever.py").write_text({json.dumps(retriever_py)}, encoding="utf-8")
(WORK_DIR / "research" / "eval_metrics.py").write_text({json.dumps(metrics_py)}, encoding="utf-8")

if str(WORK_DIR / "research") not in sys.path:
    sys.path.insert(0, str(WORK_DIR / "research"))

from kb_retriever import IslamicKBRetriever
from eval_metrics import arabic_wer, arabic_cer, terminology_recall, detect_translation_anomalies, classify_streaming_feasibility

# Download 30s intro + 30s doctrinal + 5-min long-duration excerpts from lawful public Archive.org Sheikh al-Badr Kitab al-Tawheed Lesson 01
ARCHIVE_MP3 = "https://archive.org/download/ketab-eltawhid_Badr/01.mp3"
AUDIO_INTRO_30S = ART_DIR / "sheikh_badr_intro_30s.wav"
AUDIO_DOCTRINAL_30S = ART_DIR / "sheikh_badr_doctrinal_30s.wav"
AUDIO_LONG_5M = ART_DIR / "sheikh_badr_5min.wav"

for out_wav, ss, dur in [
    (AUDIO_INTRO_30S, "00:00:10", "30"),
    (AUDIO_DOCTRINAL_30S, "00:05:00", "30"),
    (AUDIO_LONG_5M, "00:01:00", "300"),
]:
    if not out_wav.exists():
        subprocess.check_call([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-ss", ss, "-t", dur, "-i", ARCHIVE_MP3,
            "-ac", "1", "-ar", "16000", str(out_wav)
        ])
    print("Ready:", out_wav.name, f"({{out_wav.stat().st_size / 1e6:.2f}} MB)")

DATASET = json.loads((WORK_DIR / "research" / "benchmark_dataset.json").read_text(encoding="utf-8"))
RETRIEVER = IslamicKBRetriever(WORK_DIR / "knowledge-base")
RESULTS_PATH = DRIVE_OUT / "colab_benchmark_results.json"
RESULTS = json.loads(RESULTS_PATH.read_text(encoding="utf-8")) if RESULTS_PATH.exists() else {{"hardware": hw}}

def save_results():
    RESULTS_PATH.write_text(json.dumps(RESULTS, indent=2, ensure_ascii=False), encoding="utf-8")

def cleanup_gpu():
    import gc
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()

print(f"Loaded {{len(RETRIEVER.documents)}} verified Islamic KB entries and {{len(DATASET['text_translation_segments'])}} benchmark segments.")
"""
        ),
        md_cell("## Section 3 — Open-Weight Arabic ASR Benchmark (Cohere Transcribe 2 Nano vs Whisper Large V3 Turbo vs Whisper Large V3)"),
        code_cell(
            """
import soundfile as sf
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

ref_ar = DATASET["audio_sources"][0]["reference_arabic"]
audio_arr, sr = sf.read(str(AUDIO_INTRO_30S), dtype="float32")
audio_dur = len(audio_arr) / sr
device = "cuda" if torch.cuda.is_available() else "cpu"
dtype = torch.float16 if device == "cuda" else torch.float32

ASR_CANDIDATES = [
    "CohereLabs/cohere-transcribe-2.0-nano",
    "openai/whisper-large-v3-turbo",
    "openai/whisper-large-v3",
]

if "asr" not in RESULTS:
    RESULTS["asr"] = []
done_ids = {r["model_id"] for r in RESULTS["asr"] if r.get("status") == "ok"}

for model_id in ASR_CANDIDATES:
    if model_id in done_ids:
        print("Skipping completed ASR:", model_id)
        continue
    cleanup_gpu()
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    rec = {"model_id": model_id, "audio_sec": round(audio_dur, 2), "status": "ok"}
    try:
        t0 = time.perf_counter()
        if "cohere-transcribe" in model_id.lower():
            proc = AutoProcessor.from_pretrained(model_id)
            mdl = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, device_map="auto" if device == "cuda" else None)
            rec["load_sec"] = round(time.perf_counter() - t0, 2)
            t1 = time.perf_counter()
            inp = proc.apply_transcription_request(str(AUDIO_INTRO_30S), language="ar").to(mdl.device, dtype=mdl.dtype)
            with torch.inference_mode():
                out = mdl.generate(**inp)
            hyp = proc.decode(out, skip_special_tokens=True, audio_chunk_index=inp["audio_chunk_index"])[0]
            inf_sec = time.perf_counter() - t1
            del mdl, proc, inp, out
        else:
            proc = AutoProcessor.from_pretrained(model_id)
            mdl = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, low_cpu_mem_usage=True).to(device)
            pipe = pipeline("automatic-speech-recognition", model=mdl, tokenizer=proc.tokenizer, feature_extractor=proc.feature_extractor, dtype=dtype, device=0 if device == "cuda" else -1)
            rec["load_sec"] = round(time.perf_counter() - t0, 2)
            t1 = time.perf_counter()
            hyp = pipe(str(AUDIO_INTRO_30S), generate_kwargs={"language": "arabic", "task": "transcribe"})["text"].strip()
            inf_sec = time.perf_counter() - t1
            del pipe, mdl, proc

        rtf = inf_sec / audio_dur
        rec.update({
            "inference_sec": round(inf_sec, 3),
            "rtf": round(rtf, 4),
            "peak_vram_gb": round(torch.cuda.max_memory_allocated() / (1024**3), 2) if torch.cuda.is_available() else 0.0,
            "wer_norm": arabic_wer(ref_ar, hyp, True),
            "cer_norm": arabic_cer(ref_ar, hyp, True),
            "transcript": hyp,
            "streaming": classify_streaming_feasibility(rtf, min(inf_sec, 5.0 * rtf + 0.5)),
        })
        print(f"OK {model_id} | RTF={rec['rtf']} | WER={rec['wer_norm']} | VRAM={rec['peak_vram_gb']}GB")
    except Exception as e:
        rec["status"] = "error"
        rec["error"] = f"{type(e).__name__}: {e}"
        print("FAIL", model_id, rec["error"])
    finally:
        cleanup_gpu()
    RESULTS["asr"].append(rec)
    save_results()
"""
        ),
        md_cell("## Section 4 — Context-Aware Arabic → EN / BN Translation (Qwen3-4B 4-bit, Qwen3-8B 4-bit, NLLB-200-600M: Baseline vs Stage 2 Islamic KB)"),
        code_cell(
            """
from transformers import AutoModelForCausalLM, AutoModelForSeq2SeqLM, AutoTokenizer, BitsAndBytesConfig

MT_MODELS = [
    {"model_id": "facebook/nllb-200-distilled-600M", "quant": "fp16"},
    {"model_id": "Qwen/Qwen3-4B", "quant": "4bit"},
    {"model_id": "Qwen/Qwen3-8B", "quant": "4bit"},
]

if "mt" not in RESULTS:
    RESULTS["mt"] = []
done_mt = {f"{r['model_id']}:{r['quant']}" for r in RESULTS["mt"] if r.get("status") == "ok"}

for spec in MT_MODELS:
    key = f"{spec['model_id']}:{spec['quant']}"
    if key in done_mt:
        print("Skipping completed MT:", key)
        continue
    cleanup_gpu()
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()

    mid = spec["model_id"]
    rec = {"model_id": mid, "quant": spec["quant"], "status": "ok", "modes": {}}
    try:
        t0 = time.perf_counter()
        if "nllb" in mid.lower():
            tok = AutoTokenizer.from_pretrained(mid, src_lang="arb_Arab")
            mdl = AutoModelForSeq2SeqLM.from_pretrained(mid, torch_dtype=dtype).to(device)
            rec["load_sec"] = round(time.perf_counter() - t0, 2)
            for lang, nllb_tgt in (("en", "eng_Latn"), ("bn", "ben_Beng")):
                runs = []
                for seg in DATASET["text_translation_segments"]:
                    ts = time.perf_counter()
                    inp = tok(seg["arabic"], return_tensors="pt").to(device)
                    with torch.inference_mode():
                        out = mdl.generate(**inp, forced_bos_token_id=tok.convert_tokens_to_ids(nllb_tgt), max_new_tokens=200)
                    txt = tok.batch_decode(out, skip_special_tokens=True)[0].strip()
                    lat = time.perf_counter() - ts
                    tr = terminology_recall(txt, seg[f"must_include_{lang}"])
                    runs.append({"id": seg["id"], "latency_sec": round(lat, 3), "term_recall": tr["recall"], "anomalies": detect_translation_anomalies(seg["arabic"], txt, lang), "output": txt})
                rec["modes"][f"baseline_{lang}"] = {
                    "avg_latency_sec": round(sum(r["latency_sec"] for r in runs)/len(runs), 3),
                    "avg_term_recall": round(sum(r["term_recall"] for r in runs)/len(runs), 4),
                    "anomaly_count": sum(1 for r in runs if r["anomalies"]),
                    "runs": runs,
                }
            del mdl, tok
        else:
            tok = AutoTokenizer.from_pretrained(mid)
            bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
            mdl = AutoModelForCausalLM.from_pretrained(mid, quantization_config=bnb, device_map="auto")
            rec["load_sec"] = round(time.perf_counter() - t0, 2)
            for use_kb in (False, True):
                for lang, lang_label in (("en", "English"), ("bn", "Bengali (Bangla)")):
                    runs = []
                    prev = ""
                    for seg in DATASET["text_translation_segments"]:
                        hint = RETRIEVER.format_compact_context(seg["arabic"], lang, top_k=6) if use_kb else ""
                        msgs = [
                            {"role": "system", "content": f"Translate this classical Arabic Islamic lecture faithfully into {lang_label}. No commentary, no fabricated citations. Output ONLY the translation."},
                            {"role": "user", "content": "\\n\\n".join([x for x in [hint, f"Prior context: {prev}" if prev else "", f"Arabic: {seg['arabic']}"] if x])},
                        ]
                        try:
                            prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
                        except TypeError:
                            prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
                        inp = tok([prompt], return_tensors="pt").to(mdl.device)
                        ts = time.perf_counter()
                        with torch.inference_mode():
                            gen = mdl.generate(**inp, max_new_tokens=200, do_sample=False, pad_token_id=tok.eos_token_id)
                        new_ids = gen[0][inp["input_ids"].shape[1]:]
                        txt = tok.decode(new_ids, skip_special_tokens=True).strip()
                        lat = time.perf_counter() - ts
                        prev = txt[-200:]
                        tr = terminology_recall(txt, seg[f"must_include_{lang}"])
                        runs.append({"id": seg["id"], "latency_sec": round(lat, 3), "tok_s": round(len(new_ids)/max(0.001, lat), 1), "term_recall": tr["recall"], "anomalies": detect_translation_anomalies(seg["arabic"], txt, lang), "output": txt})
                    rec["modes"][f"{'kb' if use_kb else 'base'}_{lang}"] = {
                        "avg_latency_sec": round(sum(r["latency_sec"] for r in runs)/len(runs), 3),
                        "avg_term_recall": round(sum(r["term_recall"] for r in runs)/len(runs), 4),
                        "anomaly_count": sum(1 for r in runs if r["anomalies"]),
                        "runs": runs,
                    }
            del mdl, tok

        rec["peak_vram_gb"] = round(torch.cuda.max_memory_allocated() / (1024**3), 2) if torch.cuda.is_available() else 0.0
        print(f"OK {key} | VRAM={rec['peak_vram_gb']}GB |", {k: (v["avg_term_recall"], v["avg_latency_sec"]) for k, v in rec["modes"].items()})
    except Exception as e:
        rec["status"] = "error"
        rec["error"] = f"{type(e).__name__}: {e}"
        print("FAIL", key, rec["error"])
    finally:
        cleanup_gpu()
    RESULTS["mt"].append(rec)
    save_results()
"""
        ),
        md_cell("## Section 5 — Direct S2ST Benchmark: Meta SeamlessM4T v2 Large (Arabic → EN & BN Speech, CC BY-NC 4.0)"),
        code_cell(
            """
from transformers import SeamlessM4Tv2Model

if "seamless_m4t_v2" not in RESULTS:
    cleanup_gpu()
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    s2st = {"model_id": "facebook/seamless-m4t-v2-large", "license": "CC BY-NC 4.0", "status": "ok", "targets": {}}
    try:
        t0 = time.perf_counter()
        proc = AutoProcessor.from_pretrained("facebook/seamless-m4t-v2-large")
        mdl = SeamlessM4Tv2Model.from_pretrained("facebook/seamless-m4t-v2-large", torch_dtype=dtype).to(device)
        s2st["load_sec"] = round(time.perf_counter() - t0, 2)
        chunk = audio_arr[: int(12 * sr)]  # 12s chunk for T4 VRAM safety
        for lang_key, tgt in (("en", "eng"), ("bn", "ben")):
            t1 = time.perf_counter()
            inp = proc(audios=chunk, sampling_rate=sr, return_tensors="pt").to(device)
            if dtype == torch.float16 and "input_features" in inp:
                inp["input_features"] = inp["input_features"].to(dtype)
            with torch.inference_mode():
                wav = mdl.generate(**inp, tgt_lang=tgt)[0].cpu().numpy().squeeze()
            inf_s = time.perf_counter() - t1
            out_wav = DRIVE_OUT / f"seamless_m4t_v2_{lang_key}.wav"
            sf.write(str(out_wav), wav, mdl.config.sampling_rate)
            rtf = inf_s / 12.0
            s2st["targets"][lang_key] = {
                "inference_sec": round(inf_s, 3),
                "output_sec": round(len(wav) / mdl.config.sampling_rate, 2),
                "rtf": round(rtf, 4),
                "streaming": classify_streaming_feasibility(rtf, inf_s, 12.0),
                "wav": str(out_wav),
            }
        s2st["peak_vram_gb"] = round(torch.cuda.max_memory_allocated() / (1024**3), 2) if torch.cuda.is_available() else 0.0
        del mdl, proc
        print("OK SeamlessM4T v2:", json.dumps(s2st, indent=2))
    except Exception as e:
        s2st["status"] = "error"
        s2st["error"] = f"{type(e).__name__}: {e}"
        print("FAIL SeamlessM4T v2:", s2st["error"])
    finally:
        cleanup_gpu()
    RESULTS["seamless_m4t_v2"] = s2st
    save_results()
"""
        ),
        md_cell("## Section 6 — Bengali & English TTS Pronunciation Benchmark (Piper bn_BD/en_US, Meta MMS-TTS-ben)"),
        code_cell(
            """
import wave
from huggingface_hub import hf_hub_download
from piper.voice import PiperVoice

if "tts" not in RESULTS:
    tts_res = {"piper": {}, "mms_tts_ben": {}}
    for key, rel in [
        ("bn_BD", "bn/bn_BD/google/medium/bn_BD-google-medium.onnx"),
        ("en_US", "en/en_US/ryan/medium/en_US-ryan-medium.onnx"),
    ]:
        lang = "bn" if key.startswith("bn") else "en"
        onnx_p = hf_hub_download("rhasspy/piper-voices", rel)
        cfg_p = hf_hub_download("rhasspy/piper-voices", rel + ".json")
        v = PiperVoice.load(onnx_p, config_path=cfg_p)
        runs = []
        for idx, sent in enumerate(DATASET["tts_pronunciation_suite"][lang]):
            out_w = DRIVE_OUT / f"piper_{key}_{idx+1}.wav"
            t0 = time.perf_counter()
            with wave.open(str(out_w), "wb") as wf:
                v.synthesize_wav(sent, wf)
            synth_s = time.perf_counter() - t0
            with wave.open(str(out_w), "rb") as wf:
                dur_s = wf.getnframes() / float(wf.getframerate())
            runs.append({"synth_sec": round(synth_s, 3), "audio_sec": round(dur_s, 2), "rtf": round(synth_s/max(0.01, dur_s), 4), "wav": str(out_w)})
        tts_res["piper"][key] = {"avg_rtf": round(sum(r["rtf"] for r in runs)/len(runs), 4), "runs": runs}

    # Also test facebook/mms-tts-ben (CC BY-NC 4.0) for Bengali quality comparison
    try:
        from transformers import VitsModel
        tok_mms = AutoTokenizer.from_pretrained("facebook/mms-tts-ben")
        mdl_mms = VitsModel.from_pretrained("facebook/mms-tts-ben").to(device)
        runs = []
        for idx, sent in enumerate(DATASET["tts_pronunciation_suite"]["bn"]):
            t0 = time.perf_counter()
            inp = tok_mms(sent, return_tensors="pt").to(device)
            with torch.inference_mode():
                wav = mdl_mms(**inp).waveform.squeeze().cpu().numpy()
            synth_s = time.perf_counter() - t0
            dur_s = len(wav) / mdl_mms.config.sampling_rate
            out_w = DRIVE_OUT / f"mms_ben_{idx+1}.wav"
            sf.write(str(out_w), wav, mdl_mms.config.sampling_rate)
            runs.append({"synth_sec": round(synth_s, 3), "audio_sec": round(dur_s, 2), "rtf": round(synth_s/max(0.01, dur_s), 4), "wav": str(out_w)})
        tts_res["mms_tts_ben"] = {"license": "CC BY-NC 4.0", "avg_rtf": round(sum(r["rtf"] for r in runs)/len(runs), 4), "runs": runs}
        del mdl_mms, tok_mms
    except Exception as e:
        tts_res["mms_tts_ben"] = {"error": f"{type(e).__name__}: {e}"}
    finally:
        cleanup_gpu()

    RESULTS["tts"] = tts_res
    save_results()
    print(json.dumps(tts_res, indent=2))
"""
        ),
        md_cell("## Section 7 — Long-Duration (5-Minute Chunked) ASR Streaming & VRAM Stability Benchmark"),
        code_cell(
            """
# Simulates live 6-second chunked streaming across 5 minutes (50 chunks) of real Sheikh al-Badr audio
# to measure RTF stability, memory drift, and true live latency vs offline throughput.
if "long_duration_5m" not in RESULTS:
    cleanup_gpu()
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    long_arr, long_sr = sf.read(str(AUDIO_LONG_5M), dtype="float32")
    chunk_samples = 6 * long_sr
    chunks = [long_arr[i:i+chunk_samples] for i in range(0, len(long_arr), chunk_samples) if len(long_arr[i:i+chunk_samples]) >= long_sr]
    model_id = "CohereLabs/cohere-transcribe-2.0-nano"
    proc = AutoProcessor.from_pretrained(model_id)
    mdl = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, device_map="auto" if device == "cuda" else None)

    chunk_times = []
    vram_trace = []
    t_total0 = time.perf_counter()
    for idx, ch in enumerate(chunks):
        t0 = time.perf_counter()
        inp = proc.apply_transcription_request(ch, sampling_rate=long_sr, language="ar").to(mdl.device, dtype=mdl.dtype)
        with torch.inference_mode():
            out = mdl.generate(**inp)
        _ = proc.decode(out, skip_special_tokens=True, audio_chunk_index=inp["audio_chunk_index"])[0]
        chunk_times.append(time.perf_counter() - t0)
        if idx % 10 == 0 and torch.cuda.is_available():
            vram_trace.append(round(torch.cuda.memory_allocated() / (1024**3), 3))
    total_sec = time.perf_counter() - t_total0
    total_audio_sec = len(long_arr) / long_sr
    avg_chunk = sum(chunk_times) / len(chunk_times)
    max_chunk = max(chunk_times)
    RESULTS["long_duration_5m"] = {
        "model_id": model_id,
        "total_audio_sec": round(total_audio_sec, 1),
        "chunks_processed": len(chunks),
        "total_compute_sec": round(total_sec, 2),
        "overall_rtf": round(total_sec / total_audio_sec, 4),
        "avg_chunk_latency_sec": round(avg_chunk, 3),
        "max_chunk_latency_sec": round(max_chunk, 3),
        "vram_trace_gb": vram_trace,
        "peak_vram_gb": round(torch.cuda.max_memory_allocated() / (1024**3), 2) if torch.cuda.is_available() else 0.0,
    }
    del mdl, proc
    cleanup_gpu()
    save_results()
    print(json.dumps(RESULTS["long_duration_5m"], indent=2))
"""
        ),
        md_cell("## Section 8 — Compact Benchmark Summary, Download & Mandatory GPU Release"),
        code_cell(
            """
cleanup_gpu()
summary = {
    "hardware": RESULTS.get("hardware"),
    "asr": [{k: v for k, v in r.items() if k != "transcript"} for r in RESULTS.get("asr", [])],
    "asr_transcripts": {r["model_id"]: r.get("transcript") for r in RESULTS.get("asr", []) if r.get("status") == "ok"},
    "mt": [
        {
            "model_id": r["model_id"],
            "quant": r.get("quant"),
            "status": r.get("status"),
            "error": r.get("error"),
            "load_sec": r.get("load_sec"),
            "peak_vram_gb": r.get("peak_vram_gb"),
            "modes": {
                mk: {k: v for k, v in mv.items() if k != "runs"}
                for mk, mv in r.get("modes", {}).items()
            },
        }
        for r in RESULTS.get("mt", [])
    ],
    "seamless_m4t_v2": RESULTS.get("seamless_m4t_v2"),
    "tts": RESULTS.get("tts"),
    "long_duration_5m": RESULTS.get("long_duration_5m"),
}
print("=== DARSVOICE_BENCHMARK_SUMMARY_START ===")
print(json.dumps(summary, indent=2, ensure_ascii=False))
print("=== DARSVOICE_BENCHMARK_SUMMARY_END ===")
print("Saved full JSON to:", RESULTS_PATH)
try:
    from google.colab import files
    files.download(str(RESULTS_PATH))
except Exception as e:
    print("Direct download skipped:", e)
print("REMINDER: Check Colab Resources -> record CCU_AFTER and click 'Disconnect and delete runtime' immediately!")
"""
        ),
    ]

    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python", "version": "3.12"},
            "accelerator": "GPU",
            "colab": {"provenance": [], "gpuType": "T4"},
        },
        "cells": cells,
    }


if __name__ == "__main__":
    nb = build()
    OUT_NOTEBOOK.write_text(json.dumps(nb, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Built {OUT_NOTEBOOK} ({len(nb['cells'])} cells, {OUT_NOTEBOOK.stat().st_size / 1024:.1f} KB)")
