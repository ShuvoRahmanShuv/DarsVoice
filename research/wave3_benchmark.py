"""
DarsVoice Wave 3 Comprehensive GPU & CPU Benchmark Engine.

Covers:
  - Wave 3A (`wave3a_qwen3_llamacpp`):
      llama.cpp CUDA (`Q4_K_M` & `Q5_K_M`) vs Wave 2 `bitsandbytes` NF4 baseline,
      Arabic -> English -> Bengali Cascade (Direct vs Unassisted Cascade vs KB-Grounded Cascade),
      and Protected Islamic Terminology & Safety Gate suite.
  - Wave 3A Alternatives (`wave3a_alt_mt_models`):
      `google/madlad400-3b-mt` (Apache-2.0), `facebook/m2m100_1.2B` (MIT),
      and `Helsinki-NLP/opus-mt-ar-en` + `shhossain/opus-mt-en-to-bn` (Apache-2.0),
      including hybrid `Qwen3-8B EN -> MADLAD-400/M2M100 BN` cascades!
  - Wave 3B (`wave3b_vad_whisper_long`):
      Silero VAD (MIT) + Whisper Large V3 Turbo (MIT) on verified 5-min lecture
      (20-28s recorded, 5-9s live, silence hallucination test, 1-hour continuity).
  - Wave 3C (`wave3c_pronunciation_tts`):
      Before vs After Islamic Pronunciation Engine WAV evaluation for
      Piper `en_US-joe-medium` (CC0), `hexgrad/Kokoro-82M` (Apache-2.0, inline IPA),
      and Piper `bn_BD-google-medium` (CC BY-SA 4.0 + CMU).
  - Wave 3D (`wave3d_realtime_e2e`):
      Sustained 60-second end-to-end modular pipeline test (VAD -> Whisper Turbo ->
      Stage 2 KB -> llama.cpp Qwen3-8B -> Safety Gate -> Pronunciation Engine ->
      Piper TTS -> Scheduled Playback Timeline) for both EN and BN.
"""

from __future__ import annotations

import gc
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import wave
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from benchmark_runner import clear_gpu_memory, get_peak_vram_gb, reset_peak_vram
from eval_metrics import arabic_wer, terminology_recall
from kb_retriever import IslamicKBRetriever
from pronunciation_engine import WAVE3_PRONUNCIATION_SUITE, normalize_for_tts
from providers import sample_gpu_utilization
from safety_gates import PROTECTED_EXTRA_SEGMENTS, assess_translation_safety
from vad_asr_pipeline import (
    benchmark_wave3b_vad_whisper,
    build_vad_chunks,
    run_silero_vad_on_audio,
    strip_known_silence_hallucinations,
)
from wave2_benchmark import (
    SCHOLAR_CHECK_GROUPS,
    _synthesize_piper_wav,
    check_quran_fidelity_seg01,
    measure_wav_stats,
)


# ---------------------------------------------------------------------------
# llama.cpp Prebuilt Ubuntu CUDA Binary Helper (Zero 15-min C++ Build on Colab)
# ---------------------------------------------------------------------------

def ensure_llamacpp_cuda_binaries(bin_dir: Path) -> Path:
    """
    Downloads the official prebuilt ggml-org/llama.cpp Ubuntu CUDA 12.8 x64 binaries
    (plus cudart runtime libraries) and returns the path to `llama-server`.
    """
    bin_dir.mkdir(parents=True, exist_ok=True)
    for existing in bin_dir.rglob("llama-server"):
        if existing.is_file():
            os.chmod(existing, 0o755)
            return existing

    req = urllib.request.Request(
        "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10",
        headers={"User-Agent": "DarsVoice/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        releases = json.loads(r.read().decode("utf-8"))

    llama_url = None
    cudart_url = None
    for rel in releases:
        assets = rel.get("assets", [])
        l_cand = next(
            (a["browser_download_url"] for a in assets if re.search(r"^llama-.*-bin-ubuntu-cuda-12\.\d+-x64\.tar\.gz$", a["name"])),
            None,
        )
        c_cand = next(
            (a["browser_download_url"] for a in assets if re.search(r"^cudart-llama-.*-bin-ubuntu-cuda-12\.\d+-x64\.tar\.gz$", a["name"])),
            None,
        )
        if l_cand:
            llama_url = l_cand
            cudart_url = c_cand
            break

    if not llama_url:
        raise RuntimeError("Could not find official llama.cpp Ubuntu CUDA 12.x release tarball on GitHub.")

    for url in [u for u in (llama_url, cudart_url) if u]:
        tar_path = bin_dir / Path(url).name
        if not tar_path.exists():
            urllib.request.urlretrieve(url, str(tar_path))
        with tarfile.open(tar_path, "r:gz") as tf:
            tf.extractall(bin_dir)

    for found in bin_dir.rglob("llama-server"):
        if found.is_file():
            os.chmod(found, 0o755)
            return found

    raise FileNotFoundError(f"llama-server binary not found after extracting {llama_url}")


def _llama_server_env(server_bin: Path) -> dict[str, str]:
    env = dict(os.environ)
    lib_dirs = {str(server_bin.parent)}
    for so in server_bin.parent.parent.rglob("*.so*"):
        lib_dirs.add(str(so.parent))
    existing = env.get("LD_LIBRARY_PATH", "")
    env["LD_LIBRARY_PATH"] = ":".join(list(lib_dirs) + ([existing] if existing else []))
    return env


class LocalLlamaServer:
    """Context manager running llama-server strictly on 127.0.0.1 inside a single Colab cell."""

    def __init__(self, server_bin: Path, gguf_path: Path, port: int = 8081, ctx_size: int = 4096):
        self.server_bin = server_bin
        self.gguf_path = gguf_path
        self.port = port
        self.ctx_size = ctx_size
        self.proc: subprocess.Popen[str] | None = None
        self.load_sec: float = 0.0
        self.peak_vram_gb: float = 0.0

    def __enter__(self) -> "LocalLlamaServer":
        t0 = time.perf_counter()
        cmd = [
            str(self.server_bin),
            "-m", str(self.gguf_path),
            "--host", "127.0.0.1",
            "--port", str(self.port),
            "-ngl", "99",
            "-c", str(self.ctx_size),
            "--reasoning-budget", "0",
            "--no-webui",
        ]
        self.log_path = self.gguf_path.parent / f"llama_server_{self.port}.log"
        self._log_fp = open(self.log_path, "w", encoding="utf-8")
        self.proc = subprocess.Popen(
            cmd,
            stdout=self._log_fp,
            stderr=subprocess.STDOUT,
            env=_llama_server_env(self.server_bin),
            text=True,
        )
        # Wait up to 180s for /health == 200
        deadline = time.time() + 180
        while time.time() < deadline:
            if self.proc.poll() is not None:
                self._log_fp.flush()
                tail = self.log_path.read_text(encoding="utf-8", errors="ignore")[-1200:]
                raise RuntimeError(f"llama-server exited early ({self.proc.returncode}):\n{tail}")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=2) as r:
                    if r.status == 200:
                        data = json.loads(r.read().decode("utf-8", errors="ignore"))
                        if data.get("status") == "ok":
                            self.load_sec = round(time.perf_counter() - t0, 2)
                            self._sample_vram()
                            return self
            except Exception:
                pass
            time.sleep(0.5)
        raise TimeoutError("llama-server did not become healthy within 180 seconds.")

    def _sample_vram(self) -> None:
        gpu = sample_gpu_utilization()
        if gpu and gpu.get("devices"):
            used_gb = gpu["devices"][0]["memory_used_mb"] / 1024.0
            if used_gb > self.peak_vram_gb:
                self.peak_vram_gb = round(used_gb, 3)

    def chat_stream(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int = 384,
        temperature: float = 0.0,
        repeat_penalty: float = 1.08,
    ) -> dict[str, Any]:
        payload = json.dumps(
            {
                "model": "qwen3-8b",
                "messages": messages,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "repeat_penalty": repeat_penalty,
                "stream": True,
                "stream_options": {"include_usage": True},
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/v1/chat/completions",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        t0 = time.perf_counter()
        t_first: float | None = None
        chunks: list[str] = []
        completion_tokens = 0
        prompt_tokens = 0

        with urllib.request.urlopen(req, timeout=180) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    ev = json.loads(data_str)
                except Exception:
                    continue
                usage = ev.get("usage")
                if isinstance(usage, dict):
                    completion_tokens = int(usage.get("completion_tokens") or completion_tokens)
                    prompt_tokens = int(usage.get("prompt_tokens") or prompt_tokens)
                choices = ev.get("choices") or []
                if choices:
                    delta = choices[0].get("delta") or {}
                    piece = delta.get("content") or ""
                    if piece:
                        if t_first is None:
                            t_first = time.perf_counter()
                        chunks.append(piece)

        t_end = time.perf_counter()
        self._sample_vram()
        text = "".join(chunks).strip()
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()
        total_lat = t_end - t0
        ttft = (t_first - t0) if t_first is not None else total_lat
        if completion_tokens <= 0:
            completion_tokens = max(1, len(text.split()) * 2)
        gen_time = max(0.001, total_lat - ttft) if total_lat > ttft else max(0.001, total_lat)
        tps = completion_tokens / max(0.001, total_lat)
        decode_tps = completion_tokens / gen_time
        return {
            "text": text,
            "ttft_sec": round(ttft, 3),
            "latency_sec": round(total_lat, 3),
            "tokens_per_sec": round(tps, 2),
            "decode_tokens_per_sec": round(decode_tps, 2),
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
        }

    def __exit__(self, exc_type, exc, tb) -> None:
        if self.proc is not None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=10)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
        try:
            self._log_fp.close()
        except Exception:
            pass
        time.sleep(1.0)
        clear_gpu_memory()


def _eval_segment_output(seg: dict[str, Any], out_text: str, lang_code: str) -> dict[str, Any]:
    term_eval = terminology_recall(out_text, seg[f"must_include_{lang_code}"])
    scholar_eval = None
    if seg["id"] in SCHOLAR_CHECK_GROUPS:
        scholar_eval = terminology_recall(out_text, SCHOLAR_CHECK_GROUPS[seg["id"]][lang_code])
    quran_eval = check_quran_fidelity_seg01(out_text, lang_code) if seg["id"] == "seg_01_tawheed_shirk_quran" else None
    safety = assess_translation_safety(seg["id"], seg["arabic"], out_text, lang_code, quran_check=quran_eval)
    return {
        "term_recall": term_eval["recall"],
        "missed_terms": term_eval["missed"],
        "scholar_eval": scholar_eval,
        "quran_fidelity": quran_eval,
        "safety_gate": safety,
    }


def _summarize_path(seg_outs: list[dict[str, Any]]) -> dict[str, Any]:
    n = max(1, len(seg_outs))
    main_8 = [x for x in seg_outs if x["id"].startswith("seg_")]
    m = max(1, len(main_8))
    sch_hits = sum(x["scholar_eval"]["hits"] for x in seg_outs if x.get("scholar_eval"))
    sch_tot = sum(x["scholar_eval"]["total"] for x in seg_outs if x.get("scholar_eval"))
    crit_segs = sum(1 for x in seg_outs if x["safety_gate"]["status"] == "BLOCK_CRITICAL_ERROR")
    unc_segs = sum(1 for x in seg_outs if x["safety_gate"]["status"] == "FLAG_UNCERTAIN")
    total_crit = sum(x["safety_gate"]["critical_error_count"] for x in seg_outs)
    q_pass = next((x["quran_fidelity"]["passed"] for x in seg_outs if x.get("quran_fidelity")), None)
    return {
        "segments_evaluated": len(seg_outs),
        "avg_ttft_sec": round(sum(x.get("ttft_sec", 0.0) for x in seg_outs) / n, 3),
        "avg_latency_sec": round(sum(x.get("latency_sec", 0.0) for x in seg_outs) / n, 3),
        "avg_tokens_per_sec": round(sum(x.get("tokens_per_sec", 0.0) for x in seg_outs) / n, 2),
        "avg_term_recall_main8": round(sum(x["term_recall"] for x in main_8) / m, 4),
        "avg_term_recall_all": round(sum(x["term_recall"] for x in seg_outs) / n, 4),
        "scholar_names_hits": f"{sch_hits}/{sch_tot}",
        "scholar_name_recall": round(sch_hits / max(1, sch_tot), 4),
        "quran_51_56_passed": q_pass,
        "critical_error_segments": crit_segs,
        "total_critical_errors": total_crit,
        "flagged_uncertain_segments": unc_segs,
        "release_gate_passed": (crit_segs == 0 and (q_pass is not False)),
        "segments": seg_outs,
    }


def _build_direct_messages(seg: dict[str, Any], lang_code: str, kb_hint: str, prior_ctx: str) -> list[dict[str, str]]:
    lang_name = "English" if lang_code == "en" else "natural, doctrinally accurate Bangladeshi Bengali (বাংলা)"
    sys_prompt = (
        f"You are a faithful translator of classical Arabic Islamic lectures into {lang_name}. "
        "Translate ONLY what the speaker said with strict theological precision. "
        "Use the verified glossary hints provided (especially for الوجوب = obligation/ওয়াজিব, "
        "إسناده = chain of narration/সনদ, التكييف = specifying how/তাকয়ীফ). "
        "Do NOT add commentary, do NOT invent verse/hadith numbers, do NOT repeat words, and do NOT leave "
        "untranslated Arabic script in the output. Output ONLY the clean spoken translation."
    )
    parts = []
    if kb_hint:
        parts.append(kb_hint)
    if prior_ctx:
        parts.append(f"Previous sentence (context only): {prior_ctx}")
    parts.append(f"Translate this classical Arabic segment into {lang_name}:\n{seg['arabic']}")
    return [{"role": "system", "content": sys_prompt}, {"role": "user", "content": "\n\n".join(parts)}]


def _build_en_to_bn_messages(
    seg: dict[str, Any],
    english_pivot: str,
    kb_hint: str,
    include_arabic_guard: bool,
) -> list[dict[str, str]]:
    sys_prompt = (
        "You are a faithful Islamic lecture translator rendering an English translation into natural, "
        "doctrinally precise Bangladeshi Bengali (বাংলা). Preserve every Islamic term, scholar name, "
        "book title, Qur'anic verse, and Hadith faithfully. Never reverse religious rulings (obligation = ওয়াজিব, "
        "never অপরাধ), never corrupt chain of narration (সনদ/ইসনাদ). Output ONLY clean spoken Bengali."
    )
    parts = []
    if kb_hint:
        parts.append(kb_hint)
    if include_arabic_guard:
        parts.append(f"Original Arabic source (verify terminology accuracy against this):\n{seg['arabic']}")
    parts.append(f"Translate this English lecture segment into natural Bangladeshi Bengali:\n{english_pivot}")
    return [{"role": "system", "content": sys_prompt}, {"role": "user", "content": "\n\n".join(parts)}]


def benchmark_wave3a_qwen3_llamacpp(kb_dir: Path, dataset: dict[str, Any], work_dir: Path) -> dict[str, Any]:
    """
    Wave 3A Tests 1, 2, 3 via llama.cpp CUDA (`Qwen3-8B-Q4_K_M` & `Qwen3-8B-Q5_K_M`):
      - Test 1: Faster inference (Q4_K_M & Q5_K_M vs Wave 2 bitsandbytes NF4)
      - Test 2: Direct AR->BN vs Unassisted AR->EN->BN Cascade vs KB-Grounded AR->EN->BN Cascade
      - Test 3: Protected Islamic terminology & safety gate evaluation across all 10 segments
    """
    from huggingface_hub import hf_hub_download

    clear_gpu_memory()
    retriever = IslamicKBRetriever(kb_dir)
    all_segments = list(dataset["text_translation_segments"]) + list(PROTECTED_EXTRA_SEGMENTS)

    report: dict[str, Any] = {
        "engine": "llama.cpp CUDA (official prebuilt llama-server)",
        "model_repo": "Qwen/Qwen3-8B-GGUF",
        "license": "Apache-2.0",
        "kb_top_k": 10,
        "status": "ok",
        "quant_benchmarks": {},
        "cascade_comparison": {},
        "qwen3_en_pivots": {},  # exported so alt MT models can also test EN->BN hybrid cascade
    }

    try:
        server_bin = ensure_llamacpp_cuda_binaries(work_dir / "llama_bin")
        report["llama_server_bin"] = str(server_bin)

        quants = [
            ("q4_k_m", "Qwen3-8B-Q4_K_M.gguf"),
            ("q5_k_m", "Qwen3-8B-Q5_K_M.gguf"),
        ]

        best_quant_key = "q4_k_m"
        best_bn_score = -1.0

        for qkey, gguf_name in quants:
            qrec: dict[str, Any] = {"gguf_file": gguf_name, "status": "ok", "languages": {}}
            try:
                t_dl0 = time.perf_counter()
                gguf_path = Path(hf_hub_download("Qwen/Qwen3-8B-GGUF", gguf_name))
                qrec["download_or_cache_sec"] = round(time.perf_counter() - t_dl0, 2)
                qrec["file_size_gb"] = round(gguf_path.stat().st_size / (1024**3), 2)

                with LocalLlamaServer(server_bin, gguf_path, port=8081, ctx_size=4096) as srv:
                    qrec["load_sec"] = srv.load_sec
                    for lang_code in ("en", "bn"):
                        seg_outs = []
                        prior_ctx = ""
                        for seg in all_segments:
                            kb_hint = retriever.format_compact_context(seg["arabic"], target_lang=lang_code, top_k=10)
                            msgs = _build_direct_messages(seg, lang_code, kb_hint, prior_ctx)
                            res = srv.chat_stream(msgs, max_tokens=384, temperature=0.0, repeat_penalty=1.08)
                            ev = _eval_segment_output(seg, res["text"], lang_code)
                            prior_ctx = res["text"][-220:]
                            seg_outs.append(
                                {
                                    "id": seg["id"],
                                    "category": seg["category"],
                                    "output": res["text"],
                                    **{k: res[k] for k in ("ttft_sec", "latency_sec", "tokens_per_sec", "decode_tokens_per_sec", "completion_tokens")},
                                    **ev,
                                }
                            )
                        qrec["languages"][lang_code] = _summarize_path(seg_outs)
                    qrec["peak_vram_gb"] = srv.peak_vram_gb

                bn_sum = qrec["languages"]["bn"]
                score = bn_sum["avg_term_recall_all"] - 0.15 * bn_sum["critical_error_segments"]
                if score > best_bn_score:
                    best_bn_score = score
                    best_quant_key = qkey

                # Also run Test 2 Cascade Comparison on the winning quant (`q5_k_m` if it finishes cleanly, or `q4_k_m`)
                if qkey == "q4_k_m":
                    # Save EN pivots for alt MT hybrid cascades too
                    report["qwen3_en_pivots"] = {
                        x["id"]: x["output"] for x in qrec["languages"]["en"]["segments"]
                    }
            except Exception as exc:
                qrec["status"] = "error"
                qrec["error"] = f"{type(exc).__name__}: {exc}"
            report["quant_benchmarks"][qkey] = qrec

        # --- Test 2: Explicit 3-Way Cascade Comparison on best available GGUF quant ---
        winner_gguf_name = "Qwen3-8B-Q5_K_M.gguf" if (
            best_quant_key == "q5_k_m" and report["quant_benchmarks"].get("q5_k_m", {}).get("status") == "ok"
        ) else "Qwen3-8B-Q4_K_M.gguf"
        winner_qkey = "q5_k_m" if "Q5_K_M" in winner_gguf_name else "q4_k_m"
        report["cascade_quant_used"] = winner_qkey

        # Path A = already measured Direct AR->BN + Stage 2 KB on winner_qkey!
        report["cascade_comparison"]["path_a_direct_ar_bn_kb"] = report["quant_benchmarks"][winner_qkey]["languages"]["bn"]
        kb_en_map = {x["id"]: x for x in report["quant_benchmarks"][winner_qkey]["languages"]["en"]["segments"]}
        report["qwen3_en_pivots"] = {sid: rec["output"] for sid, rec in kb_en_map.items()}

        gguf_path = Path(hf_hub_download("Qwen/Qwen3-8B-GGUF", winner_gguf_name))
        with LocalLlamaServer(server_bin, gguf_path, port=8081, ctx_size=4096) as srv:
            # Path B: Unassisted AR -> EN -> BN (no KB)
            path_b_outs = []
            for seg in all_segments:
                en_msgs = _build_direct_messages(seg, "en", kb_hint="", prior_ctx="")
                en_res = srv.chat_stream(en_msgs, max_tokens=256, temperature=0.0, repeat_penalty=1.08)
                en_ev = _eval_segment_output(seg, en_res["text"], "en")

                bn_msgs = _build_en_to_bn_messages(seg, en_res["text"], kb_hint="", include_arabic_guard=False)
                bn_res = srv.chat_stream(bn_msgs, max_tokens=384, temperature=0.0, repeat_penalty=1.08)
                bn_ev = _eval_segment_output(seg, bn_res["text"], "bn")

                path_b_outs.append(
                    {
                        "id": seg["id"],
                        "category": seg["category"],
                        "en_pivot_output": en_res["text"],
                        "en_pivot_safety": en_ev["safety_gate"]["status"],
                        "output": bn_res["text"],
                        "ttft_sec": round(en_res["latency_sec"] + bn_res["ttft_sec"], 3),
                        "latency_sec": round(en_res["latency_sec"] + bn_res["latency_sec"], 3),
                        "tokens_per_sec": bn_res["tokens_per_sec"],
                        **bn_ev,
                    }
                )
            report["cascade_comparison"]["path_b_unassisted_ar_en_bn"] = _summarize_path(path_b_outs)

            # Path C: KB-Grounded AR -> EN (KB) -> BN (KB + Arabic source verification)
            path_c_outs = []
            for seg in all_segments:
                en_rec = kb_en_map[seg["id"]]
                kb_bn = retriever.format_compact_context(seg["arabic"], target_lang="bn", top_k=10)
                bn_msgs = _build_en_to_bn_messages(seg, en_rec["output"], kb_hint=kb_bn, include_arabic_guard=True)
                bn_res = srv.chat_stream(bn_msgs, max_tokens=384, temperature=0.0, repeat_penalty=1.08)
                bn_ev = _eval_segment_output(seg, bn_res["text"], "bn")
                path_c_outs.append(
                    {
                        "id": seg["id"],
                        "category": seg["category"],
                        "en_pivot_output": en_rec["output"],
                        "en_pivot_safety": en_rec["safety_gate"]["status"],
                        "output": bn_res["text"],
                        "ttft_sec": round(en_rec["latency_sec"] + bn_res["ttft_sec"], 3),
                        "latency_sec": round(en_rec["latency_sec"] + bn_res["latency_sec"], 3),
                        "tokens_per_sec": bn_res["tokens_per_sec"],
                        **bn_ev,
                    }
                )
            report["cascade_comparison"]["path_c_kb_grounded_ar_en_bn"] = _summarize_path(path_c_outs)

    except Exception as exc:
        report["status"] = "error"
        report["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()

    return report


def benchmark_wave3a_alt_mt_models(
    dataset: dict[str, Any],
    qwen3_en_pivots: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    Benchmarks permissive non-LLM multilingual Arabic->Bengali translation architectures on T4:
      1. `google/madlad400-3b-mt` (Apache-2.0) — Direct AR->BN, Direct AR->EN, + Hybrid Qwen3-EN -> MADLAD-BN
      2. `facebook/m2m100_1.2B` (MIT) — Direct AR->BN, Direct AR->EN, + Hybrid Qwen3-EN -> M2M100-BN
      3. `Helsinki-NLP/opus-mt-ar-en` + `shhossain/opus-mt-en-to-bn` (Apache-2.0) — Pure OPUS Cascade
    """
    import torch
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    all_segments = list(dataset["text_translation_segments"]) + list(PROTECTED_EXTRA_SEGMENTS)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    report: dict[str, Any] = {"device": device, "status": "ok", "models": {}}

    # 1. google/madlad400-3b-mt (Apache 2.0)
    clear_gpu_memory()
    reset_peak_vram()
    madlad_rec: dict[str, Any] = {
        "model_id": "google/madlad400-3b-mt",
        "license": "Apache-2.0",
        "status": "ok",
        "modes": {},
    }
    try:
        t0 = time.perf_counter()
        tok = AutoTokenizer.from_pretrained("google/madlad400-3b-mt")
        # T5 architectures prefer float32 or bfloat16/int8; on T4 (cc 7.5 no native bf16), load_in_8bit avoids fp16 NaN overflow!
        from transformers import BitsAndBytesConfig

        if device == "cuda":
            mdl = AutoModelForSeq2SeqLM.from_pretrained(
                "google/madlad400-3b-mt",
                quantization_config=BitsAndBytesConfig(load_in_8bit=True),
                device_map="auto",
            )
            madlad_rec["precision"] = "int8_bitsandbytes (avoids T5 fp16 overflow on T4)"
        else:
            mdl = AutoModelForSeq2SeqLM.from_pretrained("google/madlad400-3b-mt")
            madlad_rec["precision"] = "fp32_cpu"
        madlad_rec["load_sec"] = round(time.perf_counter() - t0, 2)

        def _madlad_run(src_texts: list[tuple[dict[str, Any], str]], tgt_tag: str, lang_code: str) -> dict[str, Any]:
            outs = []
            for seg, src in src_texts:
                inp = tok(f"<{tgt_tag}> {src}", return_tensors="pt", truncation=True, max_length=512).to(mdl.device)
                ts = time.perf_counter()
                with torch.inference_mode():
                    gen = mdl.generate(**inp, max_new_tokens=320, num_beams=2)
                lat = time.perf_counter() - ts
                out_text = tok.batch_decode(gen, skip_special_tokens=True)[0].strip()
                ntok = int(gen.shape[1])
                ev = _eval_segment_output(seg, out_text, lang_code)
                outs.append(
                    {
                        "id": seg["id"],
                        "category": seg["category"],
                        "output": out_text,
                        "ttft_sec": round(lat, 3),
                        "latency_sec": round(lat, 3),
                        "tokens_per_sec": round(ntok / max(0.001, lat), 2),
                        **ev,
                    }
                )
            return _summarize_path(outs)

        madlad_rec["modes"]["direct_ar_en"] = _madlad_run([(s, s["arabic"]) for s in all_segments], "2en", "en")
        madlad_rec["modes"]["direct_ar_bn"] = _madlad_run([(s, s["arabic"]) for s in all_segments], "2bn", "bn")
        if qwen3_en_pivots:
            madlad_rec["modes"]["hybrid_qwen3_en_to_madlad_bn"] = _madlad_run(
                [(s, qwen3_en_pivots.get(s["id"], s["reference_en"])) for s in all_segments], "2bn", "bn"
            )
        madlad_rec["peak_vram_gb"] = get_peak_vram_gb()
        del mdl, tok
    except Exception as exc:
        madlad_rec["status"] = "error"
        madlad_rec["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()
    report["models"]["madlad400_3b_mt"] = madlad_rec

    # 2. facebook/m2m100_1.2B (MIT)
    clear_gpu_memory()
    reset_peak_vram()
    m2m_rec: dict[str, Any] = {
        "model_id": "facebook/m2m100_1.2B",
        "license": "MIT",
        "status": "ok",
        "modes": {},
    }
    try:
        from transformers import M2M100ForConditionalGeneration, M2M100Tokenizer

        t0 = time.perf_counter()
        tok = M2M100Tokenizer.from_pretrained("facebook/m2m100_1.2B")
        mdl = M2M100ForConditionalGeneration.from_pretrained(
            "facebook/m2m100_1.2B",
            torch_dtype=torch.float16 if device == "cuda" else torch.float32,
        ).to(device)
        m2m_rec["load_sec"] = round(time.perf_counter() - t0, 2)

        def _m2m_run(src_texts: list[tuple[dict[str, Any], str]], src_lang: str, tgt_lang: str) -> dict[str, Any]:
            tok.src_lang = src_lang
            forced_bos = tok.get_lang_id(tgt_lang)
            outs = []
            for seg, src in src_texts:
                inp = tok(src, return_tensors="pt", truncation=True, max_length=512).to(device)
                ts = time.perf_counter()
                with torch.inference_mode():
                    gen = mdl.generate(**inp, forced_bos_token_id=forced_bos, max_new_tokens=320, num_beams=2)
                lat = time.perf_counter() - ts
                out_text = tok.batch_decode(gen, skip_special_tokens=True)[0].strip()
                ntok = int(gen.shape[1])
                ev = _eval_segment_output(seg, out_text, tgt_lang)
                outs.append(
                    {
                        "id": seg["id"],
                        "category": seg["category"],
                        "output": out_text,
                        "ttft_sec": round(lat, 3),
                        "latency_sec": round(lat, 3),
                        "tokens_per_sec": round(ntok / max(0.001, lat), 2),
                        **ev,
                    }
                )
            return _summarize_path(outs)

        m2m_rec["modes"]["direct_ar_en"] = _m2m_run([(s, s["arabic"]) for s in all_segments], "ar", "en")
        m2m_rec["modes"]["direct_ar_bn"] = _m2m_run([(s, s["arabic"]) for s in all_segments], "ar", "bn")
        if qwen3_en_pivots:
            m2m_rec["modes"]["hybrid_qwen3_en_to_m2m100_bn"] = _m2m_run(
                [(s, qwen3_en_pivots.get(s["id"], s["reference_en"])) for s in all_segments], "en", "bn"
            )
        m2m_rec["peak_vram_gb"] = get_peak_vram_gb()
        del mdl, tok
    except Exception as exc:
        m2m_rec["status"] = "error"
        m2m_rec["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()
    report["models"]["m2m100_1_2b"] = m2m_rec

    # 3. OPUS-MT Cascade (`Helsinki-NLP/opus-mt-ar-en` + `shhossain/opus-mt-en-to-bn`, both Apache 2.0)
    clear_gpu_memory()
    reset_peak_vram()
    opus_rec: dict[str, Any] = {
        "model_id": "Helsinki-NLP/opus-mt-ar-en + shhossain/opus-mt-en-to-bn",
        "license": "Apache-2.0 (both checkpoints)",
        "status": "ok",
        "modes": {},
    }
    try:
        t0 = time.perf_counter()
        tok_ae = AutoTokenizer.from_pretrained("Helsinki-NLP/opus-mt-ar-en")
        mdl_ae = AutoModelForSeq2SeqLM.from_pretrained("Helsinki-NLP/opus-mt-ar-en").to(device)
        tok_eb = AutoTokenizer.from_pretrained("shhossain/opus-mt-en-to-bn")
        mdl_eb = AutoModelForSeq2SeqLM.from_pretrained("shhossain/opus-mt-en-to-bn").to(device)
        opus_rec["load_sec"] = round(time.perf_counter() - t0, 2)

        en_outs = []
        bn_outs = []
        for seg in all_segments:
            t1 = time.perf_counter()
            inp1 = tok_ae(seg["arabic"], return_tensors="pt", truncation=True, max_length=512).to(device)
            with torch.inference_mode():
                g1 = mdl_ae.generate(**inp1, max_new_tokens=256)
            en_txt = tok_ae.batch_decode(g1, skip_special_tokens=True)[0].strip()
            l1 = time.perf_counter() - t1
            en_ev = _eval_segment_output(seg, en_txt, "en")
            en_outs.append({"id": seg["id"], "category": seg["category"], "output": en_txt, "ttft_sec": round(l1, 3), "latency_sec": round(l1, 3), "tokens_per_sec": round(int(g1.shape[1]) / max(0.001, l1), 2), **en_ev})

            t2 = time.perf_counter()
            inp2 = tok_eb(en_txt, return_tensors="pt", truncation=True, max_length=512).to(device)
            with torch.inference_mode():
                g2 = mdl_eb.generate(**inp2, max_new_tokens=256)
            bn_txt = tok_eb.batch_decode(g2, skip_special_tokens=True)[0].strip()
            l2 = time.perf_counter() - t2
            bn_ev = _eval_segment_output(seg, bn_txt, "bn")
            bn_outs.append({"id": seg["id"], "category": seg["category"], "en_pivot": en_txt, "output": bn_txt, "ttft_sec": round(l1 + l2, 3), "latency_sec": round(l1 + l2, 3), "tokens_per_sec": round(int(g2.shape[1]) / max(0.001, l2), 2), **bn_ev})

        opus_rec["modes"]["opus_ar_en"] = _summarize_path(en_outs)
        opus_rec["modes"]["opus_cascade_ar_en_bn"] = _summarize_path(bn_outs)
        opus_rec["peak_vram_gb"] = get_peak_vram_gb()
        del mdl_ae, tok_ae, mdl_eb, tok_eb
    except Exception as exc:
        opus_rec["status"] = "error"
        opus_rec["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()
    report["models"]["opus_mt_cascade"] = opus_rec

    return report


# ---------------------------------------------------------------------------
# Wave 3C — Pronunciation Engine Before vs After TTS Benchmark (Piper + Kokoro)
# ---------------------------------------------------------------------------

def benchmark_wave3c_pronunciation_tts(out_wav_dir: Path) -> dict[str, Any]:
    """
    Generates BEFORE (raw) vs AFTER (Islamic Pronunciation Engine) playable WAV files for:
      1. Piper `en_US-joe-medium` (MIT engine + CC0 voice)
      2. `hexgrad/Kokoro-82M` (Apache-2.0, male `am_michael` + inline Misaki IPA)
      3. Piper `bn_BD-google-medium` `spk0` (MIT engine + CC BY-SA 4.0 / CMU voice)
    """
    import numpy as np
    import soundfile as sf
    from huggingface_hub import hf_hub_download

    out_wav_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {"status": "ok", "engines": {}}

    # --- 1. Piper EN (CC0 joe) & Piper BN (CC BY-SA 4.0 google spk0) ---
    try:
        from piper.voice import PiperVoice

        piper_targets = [
            {
                "key": "piper_en_joe_cc0",
                "lang": "en",
                "norm_engine": "piper",
                "repo": "rhasspy/piper-voices",
                "onnx": "en/en_US/joe/medium/en_US-joe-medium.onnx",
                "speaker_id": None,
                "license": "MIT engine + CC0 Public Domain voice",
            },
            {
                "key": "piper_bn_google_spk0",
                "lang": "bn",
                "norm_engine": "piper",
                "repo": "rhasspy/piper-voices",
                "onnx": "bn/bn_BD/google/medium/bn_BD-google-medium.onnx",
                "speaker_id": 0,
                "license": "MIT engine + CC BY-SA 4.0 (OpenSLR 37) & CMU Permissive voice",
            },
        ]
        for spec in piper_targets:
            rec: dict[str, Any] = {"license": spec["license"], "gpu_required": False, "status": "ok", "pairs": []}
            try:
                t0 = time.perf_counter()
                onnx_p = hf_hub_download(spec["repo"], spec["onnx"])
                cfg_p = hf_hub_download(spec["repo"], spec["onnx"] + ".json")
                voice = PiperVoice.load(onnx_p, config_path=cfg_p, use_cuda=False)
                rec["load_sec"] = round(time.perf_counter() - t0, 3)

                for item in WAVE3_PRONUNCIATION_SUITE[spec["lang"]]:
                    norm = normalize_for_tts(item["text"], lang=spec["lang"], engine=spec["norm_engine"])
                    pair_entry: dict[str, Any] = {
                        "sentence_id": item["id"],
                        "target_terms": item["target_terms"],
                        "raw_text": item["text"],
                        "normalized_text": norm["tts_text"],
                        "applied_rules": norm["applied_rules"],
                    }
                    for variant, txt_in in (("before_raw", item["text"]), ("after_norm", norm["tts_text"])):
                        wav_name = f"{spec['key']}_{item['id']}_{variant}.wav"
                        wav_path = out_wav_dir / wav_name
                        s_sec = _synthesize_piper_wav(voice, txt_in, wav_path, speaker_id=spec["speaker_id"])
                        stats = measure_wav_stats(wav_path)
                        pair_entry[variant] = {
                            "wav_file": wav_name,
                            "cpu_synth_sec": round(s_sec, 3),
                            "rtf": round(s_sec / max(0.01, stats["duration_sec"]), 4),
                            **stats,
                        }
                    rec["pairs"].append(pair_entry)
            except Exception as exc:
                rec["status"] = "error"
                rec["error"] = f"{type(exc).__name__}: {exc}"
            report["engines"][spec["key"]] = rec
    except Exception as exc:
        report["engines"]["piper_error"] = {"status": "error", "error": str(exc)}

    # --- 2. Kokoro-82M (`Apache-2.0`, English male `am_michael`, CPU-measured + inline IPA!) ---
    kokoro_rec: dict[str, Any] = {
        "model_id": "hexgrad/Kokoro-82M",
        "voice": "am_michael (American English Male)",
        "license": "Apache-2.0 (model weights & Kokoro code; check individual voice pack grades in VOICES.md)",
        "gpu_required": False,
        "status": "ok",
        "pairs": [],
    }
    try:
        from kokoro import KPipeline

        t0 = time.perf_counter()
        pipe = KPipeline(lang_code="a", device="cpu")
        kokoro_rec["load_sec"] = round(time.perf_counter() - t0, 3)

        for item in WAVE3_PRONUNCIATION_SUITE["en"]:
            norm = normalize_for_tts(item["text"], lang="en", engine="kokoro")
            pair_entry = {
                "sentence_id": item["id"],
                "target_terms": item["target_terms"],
                "raw_text": item["text"],
                "normalized_text": norm["tts_text"],
                "applied_rules": norm["applied_rules"],
            }
            for variant, txt_in in (("before_raw", item["text"]), ("after_ipa", norm["tts_text"])):
                wav_name = f"kokoro_en_michael_{item['id']}_{variant}.wav"
                wav_path = out_wav_dir / wav_name
                ts = time.perf_counter()
                audio_parts = []
                for _gs, _ps, audio_chunk in pipe(txt_in, voice="am_michael", speed=1.0):
                    if audio_chunk is not None:
                        audio_parts.append(audio_chunk)
                full_audio = np.concatenate(audio_parts) if audio_parts else np.zeros(2400, dtype=np.float32)
                s_sec = time.perf_counter() - ts
                sf.write(str(wav_path), full_audio, 24000, subtype="PCM_16")
                stats = measure_wav_stats(wav_path)
                pair_entry[variant] = {
                    "wav_file": wav_name,
                    "cpu_synth_sec": round(s_sec, 3),
                    "rtf": round(s_sec / max(0.01, stats["duration_sec"]), 4),
                    **stats,
                }
            kokoro_rec["pairs"].append(pair_entry)
        del pipe
    except Exception as exc:
        kokoro_rec["status"] = "error"
        kokoro_rec["error"] = f"{type(exc).__name__}: {exc}"
    report["engines"]["kokoro_82m_en"] = kokoro_rec

    return report


# ---------------------------------------------------------------------------
# Wave 3D — Sustained 60-Second Real-Time Modular Pipeline E2E Benchmark
# ---------------------------------------------------------------------------

def benchmark_wave3d_realtime_e2e(
    audio_5min_path: Path,
    kb_dir: Path,
    work_dir: Path,
    out_wav_dir: Path,
    *,
    stream_duration_sec: float = 60.0,
) -> dict[str, Any]:
    """
    Runs a genuine sustained 60-second Arabic lecture stream through the complete candidate
    modular pipeline sequentially on Colab T4:
      Audio Stream (60 s Sheikh al-Badr) -> Silero VAD (5-9s clause chunks) ->
      Whisper Large V3 Turbo (FP16) -> Stage 2 Islamic KB (top_k=10) ->
      llama.cpp Qwen3-8B Q4_K_M -> Safety Gate -> Islamic Pronunciation Engine ->
      Piper CPU TTS (EN joe / BN google spk0) -> Scheduled Playback Timeline
    Measures exact first translated audio latency, sustained speed, playback gaps, and memory!
    """
    import numpy as np
    import soundfile as sf
    import torch
    from huggingface_hub import hf_hub_download
    from piper.voice import PiperVoice
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

    clear_gpu_memory()
    reset_peak_vram()
    out_wav_dir.mkdir(parents=True, exist_ok=True)

    audio_full, sr = sf.read(str(audio_5min_path), dtype="float32")
    if audio_full.ndim > 1:
        audio_full = audio_full.mean(axis=1)
    audio_60s = audio_full[: int(stream_duration_sec * sr)]
    actual_dur = len(audio_60s) / float(sr)

    retriever = IslamicKBRetriever(kb_dir)
    report: dict[str, Any] = {
        "stream_duration_sec": round(actual_dur, 2),
        "pipeline_stages": [
            "Silero VAD (MIT, CPU, 5-9s clause chunks)",
            "Whisper Large V3 Turbo (MIT, FP16 GPU)",
            "Stage 2 Selective Islamic KB (CPU, top_k=10)",
            "Qwen3-8B-Q4_K_M via llama.cpp CUDA (Apache-2.0)",
            "Theological Safety Gate & Uncertainty Flagger",
            "Islamic Pronunciation Engine",
            "Piper CPU TTS (en_US-joe CC0 / bn_BD-google CC BY-SA 4.0)",
            "Scheduled Gapless Playback Queue",
        ],
        "status": "ok",
        "languages": {},
    }

    try:
        # Stage 1: Silero VAD clause segmentation
        speech_segs, vad_sec = run_silero_vad_on_audio(audio_60s, sr=sr)
        utterances = build_vad_chunks(
            speech_segs, actual_dur, target_min_sec=5.0, target_max_sec=9.0, overlap_sec=0.8, pad_sec=0.2
        )
        report["vad_utterances_count"] = len(utterances)
        report["vad_cpu_sec"] = round(vad_sec, 3)

        # Stage 2: Whisper Large V3 Turbo (GPU) — transcribe utterances & measure per-utterance ASR latency
        device = "cuda" if torch.cuda.is_available() else "cpu"
        dtype = torch.float16 if device == "cuda" else torch.float32
        proc = AutoProcessor.from_pretrained("openai/whisper-large-v3-turbo")
        wmdl = AutoModelForSpeechSeq2Seq.from_pretrained(
            "openai/whisper-large-v3-turbo", torch_dtype=dtype, low_cpu_mem_usage=True
        ).to(device)
        asr_pipe = pipeline(
            "automatic-speech-recognition",
            model=wmdl,
            tokenizer=proc.tokenizer,
            feature_extractor=proc.feature_extractor,
            dtype=dtype,
            device=0 if device == "cuda" else -1,
        )

        asr_items: list[dict[str, Any]] = []
        for idx, u in enumerate(utterances):
            s_i, e_i = int(round(u["start_sec"] * sr)), int(round(u["end_sec"] * sr))
            t0 = time.perf_counter()
            out = asr_pipe(
                {"array": audio_60s[s_i:e_i], "sampling_rate": sr},
                generate_kwargs={"language": "arabic", "task": "transcribe"},
            )
            asr_lat = time.perf_counter() - t0
            txt, caught = strip_known_silence_hallucinations((out.get("text") or "").strip())
            asr_items.append({**u, "index": idx, "arabic": txt, "asr_sec": round(asr_lat, 3), "hallucinations_stripped": caught})
        report["asr_peak_vram_gb"] = get_peak_vram_gb()
        del asr_pipe, wmdl, proc
        clear_gpu_memory()

        # Stage 3–7: llama.cpp Qwen3-8B Q4_K_M + Safety Gate + Pronunciation Engine + Piper CPU TTS
        server_bin = ensure_llamacpp_cuda_binaries(work_dir / "llama_bin")
        gguf_path = Path(hf_hub_download("Qwen/Qwen3-8B-GGUF", "Qwen3-8B-Q4_K_M.gguf"))

        en_voice = PiperVoice.load(
            hf_hub_download("rhasspy/piper-voices", "en/en_US/joe/medium/en_US-joe-medium.onnx"),
            config_path=hf_hub_download("rhasspy/piper-voices", "en/en_US/joe/medium/en_US-joe-medium.onnx.json"),
            use_cuda=False,
        )
        bn_voice = PiperVoice.load(
            hf_hub_download("rhasspy/piper-voices", "bn/bn_BD/google/medium/bn_BD-google-medium.onnx"),
            config_path=hf_hub_download("rhasspy/piper-voices", "bn/bn_BD/google/medium/bn_BD-google-medium.onnx.json"),
            use_cuda=False,
        )

        with LocalLlamaServer(server_bin, gguf_path, port=8081, ctx_size=4096) as srv:
            for lang_code, voice, spk_id in (("en", en_voice, None), ("bn", bn_voice, 0)):
                timeline: list[dict[str, Any]] = []
                prior_ctx = ""
                playback_cursor = 0.0
                total_gaps_sec = 0.0
                gap_events = 0
                combined_wav_parts: list[np.ndarray] = []
                total_compute_sec = 0.0

                for item in asr_items:
                    if not item["arabic"]:
                        continue
                    t_kb0 = time.perf_counter()
                    kb_hint = retriever.format_compact_context(item["arabic"], target_lang=lang_code, top_k=10)
                    kb_ms = (time.perf_counter() - t_kb0) * 1000.0

                    msgs = _build_direct_messages({"arabic": item["arabic"]}, lang_code, kb_hint, prior_ctx)
                    mt_res = srv.chat_stream(msgs, max_tokens=256, temperature=0.0, repeat_penalty=1.08)
                    safety = assess_translation_safety(f"live_u{item['index']}", item["arabic"], mt_res["text"], lang_code)
                    prior_ctx = mt_res["text"][-200:]

                    norm = normalize_for_tts(mt_res["text"], lang=lang_code, engine="piper")
                    u_wav = out_wav_dir / f"e2e_{lang_code}_u{item['index']:02d}.wav"
                    tts_sec = _synthesize_piper_wav(voice, norm["tts_text"], u_wav, speaker_id=spk_id)
                    wstats = measure_wav_stats(u_wav)

                    # Read generated PCM to assemble continuous playable 60s demo dub
                    seg_pcm, seg_sr = sf.read(str(u_wav), dtype="float32")
                    combined_wav_parts.append(seg_pcm)
                    combined_wav_parts.append(np.zeros(int(0.18 * seg_sr), dtype=np.float32))

                    # Exact simulated real-time schedule:
                    # Utterance audio finishes arriving at `item["end_sec"]`.
                    # Ready to play at `audio_ready_t = item["end_sec"] + asr_sec + kb_sec + mt_sec + tts_sec`.
                    stage_compute = item["asr_sec"] + (kb_ms / 1000.0) + mt_res["latency_sec"] + tts_sec
                    total_compute_sec += stage_compute
                    ready_t = item["end_sec"] + stage_compute
                    if playback_cursor == 0.0:
                        play_start = ready_t
                    elif ready_t > playback_cursor:
                        gap = ready_t - playback_cursor
                        total_gaps_sec += gap
                        gap_events += 1
                        play_start = ready_t
                    else:
                        play_start = playback_cursor
                    play_end = play_start + wstats["duration_sec"]
                    playback_cursor = play_end

                    timeline.append(
                        {
                            "index": item["index"],
                            "audio_span": [item["start_sec"], item["end_sec"]],
                            "arabic": item["arabic"],
                            "translation": mt_res["text"],
                            "tts_text": norm["tts_text"],
                            "safety_status": safety["status"],
                            "asr_sec": item["asr_sec"],
                            "kb_ms": round(kb_ms, 2),
                            "mt_ttft_sec": mt_res["ttft_sec"],
                            "mt_sec": mt_res["latency_sec"],
                            "mt_tps": mt_res["tokens_per_sec"],
                            "tts_sec": round(tts_sec, 3),
                            "tts_audio_sec": wstats["duration_sec"],
                            "ready_at_sec": round(ready_t, 2),
                            "play_window_sec": [round(play_start, 2), round(play_end, 2)],
                            "lag_behind_speaker_sec": round(play_start - item["end_sec"], 2),
                        }
                    )

                # Save continuous stitched 60s translated speech sample
                stitched_wav = out_wav_dir / f"wave3d_60s_modular_{lang_code}.wav"
                if combined_wav_parts:
                    sf.write(str(stitched_wav), np.concatenate(combined_wav_parts), 22050, subtype="PCM_16")

                first_audio_lat = timeline[0]["ready_at_sec"] if timeline else 0.0
                avg_lag = sum(x["lag_behind_speaker_sec"] for x in timeline) / max(1, len(timeline))
                sustained_rtf = total_compute_sec / max(0.01, actual_dur)
                if sustained_rtf <= 0.75 and first_audio_lat <= 10.0:
                    mode_class = "GENUINE_CONTINUOUS_LIVE_VIABLE"
                elif sustained_rtf <= 1.0:
                    mode_class = "STREAMING_BUFFERED_LIVE (sustainable throughput, delayed first audio)"
                else:
                    mode_class = "OFFLINE_OR_DELAYED_ONLY (compute exceeds real time)"

                report["languages"][lang_code] = {
                    "utterances_translated": len(timeline),
                    "first_translated_audio_latency_sec": round(first_audio_lat, 2),
                    "avg_compute_lag_after_utterance_sec": round(avg_lag, 2),
                    "total_pipeline_compute_sec": round(total_compute_sec, 2),
                    "sustained_pipeline_rtf": round(sustained_rtf, 4),
                    "playback_gap_events": gap_events,
                    "total_playback_gaps_sec": round(total_gaps_sec, 2),
                    "safety_blocked_count": sum(1 for x in timeline if x["safety_status"] == "BLOCK_CRITICAL_ERROR"),
                    "safety_flagged_count": sum(1 for x in timeline if x["safety_status"] == "FLAG_UNCERTAIN"),
                    "classification": mode_class,
                    "stitched_wav_file": stitched_wav.name,
                    "utterances": timeline,
                }
            report["mt_peak_vram_gb"] = srv.peak_vram_gb

    except Exception as exc:
        report["status"] = "error"
        report["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()

    return report
