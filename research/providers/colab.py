"""
Native Google Colab provider adapter for DarsVoice AI Lab.

Live account verification (Dec 25, 2026 on samshamim686@gmail.com):
- Subscription shown in Colab: Free tier ("You are not subscribed", 0.00 CCUs).
- Available free accelerators: T4 GPU (~15 GB VRAM, ~12.7 GB system RAM), CPU, v5e-1 TPU.
- Locked: L4, A100, G4, H100, v6e-1 TPU, High-RAM toggle.
- Limits: 12-hour max runtime, idle timeouts, no background execution on free tier.
- Storage: Ephemeral /content disk (~78-112 GB) + optional Google Drive mirror for compact JSON/WAV outputs.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import ProviderAdapter, ProviderLimits, ProviderPaths


class ColabAdapter(ProviderAdapter):
    name = "colab"
    display_name = "Google Colab (Free T4 GPU / Pro CCU-Guarded)"
    native_workflow = "Native Google Colab Notebook (research/DarsVoice_AI_Lab.ipynb)"

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        e = env if env is not None else os.environ
        return bool(e.get("COLAB_RELEASE_TAG") or e.get("COLAB_GPU") or Path("/content").exists())

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        if Path("/content").exists():
            work = Path("/content/darsvoice_lab")
            drive_root = Path("/content/drive/MyDrive/DarsVoice_AI_Lab")
            use_drive = drive_root.parent.exists()
            ckpt = (drive_root / "checkpoints") if use_drive else (work / "checkpoints")
            arts = (drive_root / "artifacts") if use_drive else (work / "artifacts")
            return ProviderPaths(
                work_dir=work,
                hf_cache_dir=Path("/content/hf_cache"),
                checkpoint_dir=ckpt,
                artifacts_dir=arts,
                persistent_storage_note="Ephemeral /content/hf_cache for multi-GB weights; compact JSON/WAV artifacts mirrored to Google Drive when mounted.",
            )
        work = root_dir / "test-artifacts" / "colab_sim"
        return ProviderPaths(
            work_dir=work,
            hf_cache_dir=work / "hf_cache",
            checkpoint_dir=work / "checkpoints",
            artifacts_dir=work / "artifacts",
            persistent_storage_note="Simulated local Colab path (outside live /content).",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=12.0,
            free_quota_summary="Free Tier T4 GPU (~15 GB VRAM, ~12.7 GB RAM, dynamic daily usage limits); current account shows 0 CCUs.",
            reset_cadence="Dynamic (Free Tier); monthly/90-day expiry if Pro CCUs active",
            card_required=False,
            background_allowed=False,
            public_serving_allowed=False,
            notes=[
                "Never use ngrok, cloudflared, SSH, or public server hosting on Colab.",
                "Never spend >25% of monthly CCUs if Pro CCUs are later activated; never enable Pay As You Go.",
                "Load strictly 1 model at a time on 15 GB T4 VRAM with 4-bit NF4 for Qwen3-4B/8B.",
                "Always click Runtime -> Disconnect and delete runtime immediately after benchmarks finish.",
            ],
        )

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        ok, msg = super().preflight_check(task_name, hardware, allow_paid)
        if not ok:
            return ok, msg
        if task_name not in ("kb_retrieval", "tts_piper_cpu", "tts_wave2_eval", "wave3c_pronunciation_tts") and not hardware.get("gpu"):
            return False, "Colab GPU runtime not attached. Select Runtime -> Change runtime type -> T4 GPU."
        return True, "OK (Colab T4 sequential budget check passed)"

    def post_task_cleanup(self) -> str:
        base = super().post_task_cleanup()
        return f"{base} Record Colab CCU_AFTER and click 'Runtime -> Disconnect and delete runtime' once finished."
