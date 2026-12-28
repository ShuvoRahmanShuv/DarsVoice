"""
Native Modal serverless job provider adapter for DarsVoice AI Lab.

Official verified specs (Dec 27, 2026 from modal.com/pricing & /docs/guide/billing):
- Starter Plan: $0/mo base + $30/month included compute credits (per-second GPU/CPU
  Functions & Sandboxes, 1 TiB/mo egress, 1 TiB/mo Volumes free, 10 GPU concurrency).
- CRITICAL RESTRICTIONS:
  1. Payment method on file IS REQUIRED to use Modal ("Note that you must have a payment
     method on file in order to use Modal"). Do NOT activate unless user sets a hard
     Workspace spend limit ($0 out-of-pocket overage) explicitly.
  2. The $30/month credits cover serverless GPU/CPU compute ONLY — they explicitly do NOT
     cover token-based Model APIs (billed from first request effective Sept 1, 2026).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import ProviderAdapter, ProviderLimits, ProviderPaths


class ModalAdapter(ProviderAdapter):
    name = "modal"
    display_name = "Modal Starter ($30/mo Compute Credits — Card Required, Conditional)"
    native_workflow = "Native Modal CLI job (`modal run research/modal_darsvoice_job.py`)"

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        e = env if env is not None else os.environ
        return bool(e.get("MODAL_ENVIRONMENT") or e.get("MODAL_TASK_ID") or e.get("MODAL_IS_REMOTE"))

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        vol_root = Path("/vol/darsvoice") if Path("/vol/darsvoice").exists() else (root_dir / "test-artifacts" / "modal_sim")
        return ProviderPaths(
            work_dir=vol_root,
            hf_cache_dir=vol_root / "hf_cache",
            checkpoint_dir=vol_root / "checkpoints",
            artifacts_dir=vol_root / "artifacts",
            persistent_storage_note="Modal Volume (/vol/darsvoice, up to 1 TiB/mo free on Starter) persists HF weights and benchmark checkpoints across scale-to-zero runs.",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=1.0,
            free_quota_summary="$30/mo Starter serverless GPU/CPU compute credits (~50 hrs T4 @ ~$0.59/hr, per-second billing).",
            reset_cadence="Monthly",
            card_required=True,
            background_allowed=True,
            public_serving_allowed=False,
            notes=[
                "PAYMENT METHOD REQUIRED ON FILE: Strictly conditional — never enter a card automatically.",
                "Credits apply ONLY to GPU/CPU Functions & Sandboxes, NEVER token-based Model APIs.",
                "Set a Workspace spend limit to $0 out-of-pocket before running any job.",
                "Use hard timeout (<=1800 s per task) and scale-to-zero containers so zero GPU idles.",
            ],
        )

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        ok, msg = super().preflight_check(task_name, hardware, allow_paid)
        if not ok:
            return ok, msg
        if os.environ.get("DARSVOICE_MODAL_COMPUTE_CREDITS_VERIFIED") != "1" and not self.is_current_env():
            return (
                False,
                "Modal requires a payment method on file and explicit Workspace spend-limit setup. "
                "Set DARSVOICE_MODAL_COMPUTE_CREDITS_VERIFIED=1 only after confirming $30 Starter credits and $0 overage cap.",
            )
        return True, "OK (Modal serverless GPU container compute verified)"

    def post_task_cleanup(self) -> str:
        base = super().post_task_cleanup()
        return f"{base} Commit Modal Volume and let container scale to zero immediately (per-second billing stops at exit)."


def generate_modal_job_script() -> str:
    """Returns a genuine native Modal Python job template (invoked via `modal run`, never a fake API)."""
    return '''"""
Native Modal T4 GPU benchmark job for DarsVoice AI Lab.
Run ONLY after verifying your Starter $30/mo compute credits and setting a $0 overage cap:
  modal run modal_darsvoice_job.py --tasks asr_cohere_nano,mt_qwen3_4b_4bit
"""
import modal

app = modal.App("darsvoice-ai-lab")
vol = modal.Volume.from_name("darsvoice-lab-vol", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "transformers[torch,audio]>=5.27.0",
        "accelerate>=1.0.0",
        "bitsandbytes>=0.45.0",
        "soundfile",
        "sentencepiece",
        "protobuf",
        "piper-tts",
        "huggingface_hub",
    )
)

@app.function(
    image=image,
    gpu="T4",
    timeout=1800,  # Hard 30-min cap to protect Starter compute credits
    volumes={"/vol/darsvoice": vol},
)
def run_benchmark(tasks: str = "asr_cohere_nano"):
    import subprocess
    cmd = [
        "python",
        "/vol/darsvoice/repo/research/portable_benchmark_runner.py",
        "--provider", "modal",
        "--tasks", tasks,
    ]
    subprocess.check_call(cmd)
    vol.commit()
'''
