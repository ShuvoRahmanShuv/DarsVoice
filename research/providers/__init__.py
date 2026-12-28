"""
Provider-independent runtime detection and adapter registry for DarsVoice AI Lab.

Uses each provider's native execution environment (notebook, Studio, Gradio Space,
or Modal job) without fake cloud APIs or unsupported automated access.
"""

from __future__ import annotations

import gc
import os
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class ProviderPaths:
    work_dir: Path
    hf_cache_dir: Path
    checkpoint_dir: Path
    artifacts_dir: Path
    persistent_storage_note: str


@dataclass(frozen=True)
class ProviderLimits:
    max_session_hours: float | None
    free_quota_summary: str
    reset_cadence: str
    card_required: bool
    background_allowed: bool
    public_serving_allowed: bool
    notes: list[str] = field(default_factory=list)


class ProviderAdapter:
    name: str = "local_cpu"
    display_name: str = "Local Workstation (CPU)"
    native_workflow: str = "Local Python script execution"
    supported_tasks: set[str] = {
        "kb_retrieval",
        "tts_piper_cpu",
        "asr_cohere_nano",
        "asr_whisper_turbo",
        "mt_qwen3_4b_4bit",
        "mt_qwen3_8b_4bit",
        "s2st_seamless_m4t_v2",
        "long_duration_5m",
        "mt_qwen3_8b_4bit_wave2",
        "asr_whisper_turbo_5min",
        "tts_wave2_eval",
        "wave3a_qwen3_llamacpp",
        "wave3a_alt_mt_models",
        "wave3b_vad_whisper_long",
        "wave3c_pronunciation_tts",
        "wave3d_realtime_e2e",
    }

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        return True

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        work = root_dir / "test-artifacts" / "portable_lab"
        return ProviderPaths(
            work_dir=work,
            hf_cache_dir=work / "hf_cache",
            checkpoint_dir=work / "checkpoints",
            artifacts_dir=work / "artifacts",
            persistent_storage_note="Local SSD filesystem (persistent).",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=None,
            free_quota_summary="Unlimited local CPU (HP EliteBook 840 G6: i5-8265U, 16 GB RAM, no CUDA GPU).",
            reset_cadence="N/A",
            card_required=False,
            background_allowed=True,
            public_serving_allowed=False,
            notes=[
                "Suitable for KB retrieval (<1 ms), evaluation metrics, Piper ONNX TTS, and small preprocessing.",
                "Do not force large unquantized ASR/LLM models onto CPU-only laptops.",
            ],
        )

    def configure_environment(self, paths: ProviderPaths) -> None:
        for p in (paths.work_dir, paths.hf_cache_dir, paths.checkpoint_dir, paths.artifacts_dir):
            p.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("HF_HOME", str(paths.hf_cache_dir))
        os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(paths.hf_cache_dir / "hub"))
        os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        if allow_paid:
            return False, "Blocked: DarsVoice enforces a strict $0 research budget (allow_paid must remain False)."
        if task_name not in self.supported_tasks:
            return False, f"Task '{task_name}' is not supported on provider '{self.name}'."
        if self.name == "local_cpu" and task_name not in ("kb_retrieval", "tts_piper_cpu", "tts_wave2_eval", "wave3c_pronunciation_tts") and not hardware.get("gpu"):
            return (
                False,
                f"Task '{task_name}' requires a CUDA GPU; local_cpu lacks GPU acceleration. Run this task on Kaggle T4 x2 or Colab T4.",
            )
        return True, "OK"

    def post_task_cleanup(self) -> str:
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
        except Exception:
            pass
        return "Cleared Python GC and CUDA cache (if present)."


def sample_gpu_utilization() -> dict[str, Any] | None:
    """Samples real GPU utilization and memory via nvidia-smi without external dependencies."""
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            timeout=5,
        ).decode("utf-8", errors="replace").strip()
        if not out:
            return None
        gpus = []
        for line in out.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 6:
                gpus.append(
                    {
                        "index": int(parts[0]),
                        "name": parts[1],
                        "utilization_gpu_pct": float(parts[2]),
                        "memory_used_mb": float(parts[3]),
                        "memory_total_mb": float(parts[4]),
                        "temperature_c": float(parts[5]),
                    }
                )
        if not gpus:
            return None
        return {
            "gpu_count": len(gpus),
            "avg_utilization_pct": round(sum(g["utilization_gpu_pct"] for g in gpus) / len(gpus), 1),
            "devices": gpus,
        }
    except Exception:
        return None


from .kaggle import KaggleAdapter
from .colab import ColabAdapter
from .modal import ModalAdapter
from .huggingface_zerogpu import HuggingFaceZeroGPUAdapter
from .lightning import LightningAdapter


ADAPTER_REGISTRY: dict[str, type[ProviderAdapter]] = {
    "kaggle": KaggleAdapter,
    "colab": ColabAdapter,
    "modal": ModalAdapter,
    "huggingface_zerogpu": HuggingFaceZeroGPUAdapter,
    "lightning": LightningAdapter,
    "local_cpu": ProviderAdapter,
}


def detect_provider(override: str | None = None, env: dict[str, str] | None = None) -> ProviderAdapter:
    """Detects the active execution environment using authentic runtime signals."""
    if override:
        key = override.strip().lower()
        if key not in ADAPTER_REGISTRY:
            raise ValueError(f"Unknown provider '{override}'. Valid: {sorted(ADAPTER_REGISTRY)}")
        return ADAPTER_REGISTRY[key]()

    check_env = env if env is not None else dict(os.environ)
    # Check cloud providers in deterministic precedence order before falling back to local_cpu
    for key in ("kaggle", "colab", "modal", "huggingface_zerogpu", "lightning"):
        adapter = ADAPTER_REGISTRY[key]()
        if adapter.is_current_env(check_env):
            return adapter
    return ProviderAdapter()
