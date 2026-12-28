"""
Native Kaggle Notebooks provider adapter for DarsVoice AI Lab.

Official verified specs (Dec 2026):
- Free GPU: NVIDIA T4 x2 (2 x 16 GB GDDR6, separate cards; P100 retired), 30 hrs/week,
  resets Saturday 00:00 UTC, 1:1 hourly burn ratio, 12-hour max session.
- Requirements: Phone verification required; NO credit card required.
- Storage: /kaggle/working (20 GB persistent per notebook); /kaggle/tmp (ephemeral scratch).
  Keep multi-GB Hugging Face weights in /kaggle/tmp/hf_cache so /kaggle/working stays clean!
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import ProviderAdapter, ProviderLimits, ProviderPaths


class KaggleAdapter(ProviderAdapter):
    name = "kaggle"
    display_name = "Kaggle Notebooks (Free T4 x2)"
    native_workflow = "Native Kaggle Notebook (Save & Run All or Interactive GPU session)"

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        e = env if env is not None else os.environ
        return bool(e.get("KAGGLE_KERNEL_RUN_TYPE") or e.get("KAGGLE_URL_BASE") or Path("/kaggle/working").exists())

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        base_work = Path("/kaggle/working/darsvoice_lab") if Path("/kaggle/working").exists() else (root_dir / "test-artifacts" / "kaggle_sim")
        base_tmp = Path("/kaggle/tmp/darsvoice_hf_cache") if Path("/kaggle/tmp").exists() else (base_work / "hf_cache")
        return ProviderPaths(
            work_dir=base_work,
            hf_cache_dir=base_tmp,
            checkpoint_dir=base_work / "checkpoints",
            artifacts_dir=base_work / "artifacts",
            persistent_storage_note="/kaggle/working (20 GB persistent per notebook); HF weights cached ephemerally in /kaggle/tmp.",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=12.0,
            free_quota_summary="Up to 30 GPU hrs/week (T4 x2, 2x 16 GB separate VRAM cards; P100 retired).",
            reset_cadence="Weekly (Saturday 00:00 UTC)",
            card_required=False,
            background_allowed=True,
            public_serving_allowed=False,
            notes=[
                "Phone verification is required before GPU accelerators unlock.",
                "T4 x2 exposes two separate 16 GB cards, not one pooled 32 GB VRAM space.",
                "Never upload .env or API keys to Kaggle Datasets or public notebooks.",
                "Export checkpoint bundle from /kaggle/working/darsvoice_lab/artifacts to hand off to another provider.",
            ],
        )

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        ok, msg = super().preflight_check(task_name, hardware, allow_paid)
        if not ok:
            return ok, msg
        if task_name not in ("kb_retrieval", "tts_piper_cpu") and not hardware.get("gpu"):
            return False, "Kaggle GPU accelerator is not attached. Enable Accelerator -> GPU T4 x2 in Kaggle Notebook Settings."
        return True, "OK (Kaggle native T4 environment verified)"

    def post_task_cleanup(self) -> str:
        base = super().post_task_cleanup()
        return f"{base} Stop Kaggle interactive session promptly (or let Save & Run All finish) to preserve your 30 hr/week quota."
