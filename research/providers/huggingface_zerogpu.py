"""
Native Hugging Face ZeroGPU provider adapter for DarsVoice AI Lab.

Official verified specs (Dec 2026, huggingface.co/docs/hub/spaces-zerogpu):
- Backing GPU (2026): NVIDIA RTX Pro 6000 Blackwell slices — Large (48 GB VRAM, 1x quota)
  and Xlarge (96 GB VRAM, 2x quota).
- Free verified personal accounts (email verified, >30 days old): up to 2 ZeroGPU Spaces,
  ~5 GPU-minutes/day quota (resets 24h after first use).
- STRICT COMPATIBILITY: Gradio SDK ONLY (`@spaces.GPU(duration=60)`), short burst tasks ONLY.
  Never use for long 5/15/30-min benchmarks or as a public inference backend.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import ProviderAdapter, ProviderLimits, ProviderPaths


class HuggingFaceZeroGPUAdapter(ProviderAdapter):
    name = "huggingface_zerogpu"
    display_name = "Hugging Face ZeroGPU (Gradio Short-Burst Only)"
    native_workflow = "Native Hugging Face Gradio Space with `@spaces.GPU(duration=60)`"
    # Explicitly restrict to short-burst tasks that fit well within ~5 GPU-min/day
    supported_tasks = {
        "kb_retrieval",
        "tts_piper_cpu",
        "asr_cohere_nano",
        "asr_whisper_turbo",
        "mt_qwen3_4b_4bit",
        "s2st_seamless_m4t_v2",
    }

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        e = env if env is not None else os.environ
        return bool(e.get("SPACES_ZERO_GPU") or (e.get("SPACE_ID") and e.get("SYSTEM") == "spaces"))

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        base = Path("/tmp/darsvoice_zerogpu") if Path("/tmp").exists() and self.is_current_env() else (root_dir / "test-artifacts" / "zerogpu_sim")
        return ProviderPaths(
            work_dir=base,
            hf_cache_dir=base / "hf_cache",
            checkpoint_dir=base / "checkpoints",
            artifacts_dir=base / "artifacts",
            persistent_storage_note="Ephemeral Space container disk only — download JSON/WAV results via Gradio UI immediately after each burst.",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=0.08,  # ~5 GPU-minutes/day on free accounts
            free_quota_summary="~5 GPU-minutes/day on free verified accounts (>30 days old), up to 2 Gradio Spaces (RTX Pro 6000 Blackwell 48 GB Large slice).",
            reset_cadence="Rolling 24 hours from first GPU usage",
            card_required=False,
            background_allowed=False,
            public_serving_allowed=False,
            notes=[
                "Gradio SDK ONLY (`@spaces.GPU(duration=60)`).",
                "Rejects long-duration (5/15/30-min) and multi-model heavy runs to respect free daily quota.",
                "Never use ZeroGPU as an unlimited public DarsVoice inference backend.",
            ],
        )

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        ok, msg = super().preflight_check(task_name, hardware, allow_paid)
        if not ok:
            return ok, msg
        if task_name == "long_duration_5m":
            return False, "Blocked: long_duration_5m exceeds ZeroGPU short-burst (~60s) policy."
        return True, "OK (ZeroGPU short-burst Gradio task approved)"

    def post_task_cleanup(self) -> str:
        base = super().post_task_cleanup()
        return f"{base} ZeroGPU slice automatically releases when the `@spaces.GPU` function returns."
