"""
Native Lightning AI Studio provider adapter for DarsVoice AI Lab.

Live verification (Dec 27, 2026 from Bangladesh):
- https://lightning.ai/ returned HTTP 403 GEO-RESTRICTION:
  "Coming soon — Apologies, but Lightning hasn't expanded to your area yet."
- Official docs (for supported regions): 1 free CPU Studio (16 GB RAM, 4h manual restart,
  10 GB free persistent storage, no card required). GPUs are NOT free — they consume
  promotional credits (1 credit = $1; T4 ~$0.55/hr, L4 ~$0.79/hr).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import ProviderAdapter, ProviderLimits, ProviderPaths


class LightningAdapter(ProviderAdapter):
    name = "lightning"
    display_name = "Lightning AI Studio (CPU Free; GPU Promotional Credits Only; Geo-Restricted in BD)"
    native_workflow = "Native Lightning AI Studio workspace (`/teamspace/studios/this_studio`)"

    def is_current_env(self, env: dict[str, str] | None = None) -> bool:
        e = env if env is not None else os.environ
        return bool(e.get("LIGHTNING_CLOUD_PROJECT_ID") or Path("/teamspace/studios/this_studio").exists())

    def get_paths(self, root_dir: Path) -> ProviderPaths:
        studio = Path("/teamspace/studios/this_studio/darsvoice_lab") if Path("/teamspace/studios/this_studio").exists() else (root_dir / "test-artifacts" / "lightning_sim")
        tmp_cache = Path("/tmp/darsvoice_hf_cache") if Path("/teamspace/studios/this_studio").exists() else (studio / "hf_cache")
        return ProviderPaths(
            work_dir=studio,
            hf_cache_dir=tmp_cache,
            checkpoint_dir=studio / "checkpoints",
            artifacts_dir=studio / "artifacts",
            persistent_storage_note="10 GB free persistent Studio Drive (extra storage bills $0.10/GB/mo) — keep HF weights in ephemeral /tmp!",
        )

    def get_limits(self) -> ProviderLimits:
        return ProviderLimits(
            max_session_hours=4.0,
            free_quota_summary="1 free CPU Studio (16 GB RAM, 4h restart, 10 GB storage). GPUs require verified free promotional credits. Currently HTTP 403 geo-restricted in Bangladesh.",
            reset_cadence="One-time promotional GPU credits (if offered); CPU Studio continuous with 4h restarts",
            card_required=False,
            background_allowed=False,
            public_serving_allowed=False,
            notes=[
                "LIVE VERIFICATION (Dec 27, 2026): https://lightning.ai/ returned HTTP 403 geo-block in Bangladesh.",
                "Never start a GPU Studio unless actual verified free promotional credits are displayed.",
                "Keep persistent storage strictly under 10 GB (use /tmp for HF weights) to avoid storage charges.",
            ],
        )

    def preflight_check(
        self, task_name: str, hardware: dict[str, Any], allow_paid: bool = False
    ) -> tuple[bool, str]:
        ok, msg = super().preflight_check(task_name, hardware, allow_paid)
        if not ok:
            return ok, msg
        gpu_tasks = {
            "asr_cohere_nano",
            "asr_whisper_turbo",
            "mt_qwen3_4b_4bit",
            "mt_qwen3_8b_4bit",
            "s2st_seamless_m4t_v2",
            "long_duration_5m",
        }
        if task_name in gpu_tasks:
            credits_verified = os.environ.get("DARSVOICE_LIGHTNING_FREE_CREDITS_VERIFIED") == "1"
            if not credits_verified or not hardware.get("gpu"):
                return (
                    False,
                    "Blocked: Lightning AI GPU requires verified free promotional credits "
                    "(DARSVOICE_LIGHTNING_FREE_CREDITS_VERIFIED=1) and an attached GPU. Use CPU Studio for kb_retrieval / tts_piper_cpu only.",
                )
        return True, "OK (Lightning AI preflight passed)"

    def post_task_cleanup(self) -> str:
        base = super().post_task_cleanup()
        return f"{base} Stop/sleep Lightning Studio immediately so promotional credits are never drained."
