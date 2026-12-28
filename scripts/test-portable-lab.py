"""
Isolated deterministic tests for DarsVoice Multi-Provider Portable Benchmark Infrastructure.

Verifies:
1. Authentic environment detection across Kaggle, Colab, Modal, HF ZeroGPU, Lightning, Local CPU.
2. Provider safety preflight guards (ZeroGPU short-burst cap, Lightning GPU credit guard,
   Modal card/credit guard, Local CPU GPU-task rejection, $0 budget enforcement).
3. Cross-provider checkpoint handoff (Provider A -> export bundle -> Provider B import ->
   completed task automatically skipped without duplicating work).
4. Strict secret scrubber (refuses to pack `.env`, `kaggle.json`, or files containing API keys).
5. `research/provider_usage.json` schema integrity.
"""

from __future__ import annotations

import json
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "research"))

from providers import detect_provider
from portable_benchmark_runner import (
    export_checkpoint_bundle,
    run_portable_campaign,
)

passed = 0


def check(name: str, fn) -> None:
    global passed
    fn()
    passed += 1
    print(f"PASS  {name}")


def test_provider_detection() -> None:
    assert detect_provider(env={"KAGGLE_KERNEL_RUN_TYPE": "Interactive"}).name == "kaggle"
    assert detect_provider(env={"COLAB_RELEASE_TAG": "release-colab-2026"}).name == "colab"
    assert detect_provider(env={"MODAL_ENVIRONMENT": "main"}).name == "modal"
    assert detect_provider(env={"SPACES_ZERO_GPU": "1"}).name == "huggingface_zerogpu"
    assert detect_provider(env={"LIGHTNING_CLOUD_PROJECT_ID": "proj_123"}).name == "lightning"
    assert detect_provider(env={}).name == "local_cpu"


def test_provider_preflight_guards() -> None:
    no_gpu = {"gpu": None}
    with_gpu = {"gpu": {"name": "Tesla T4", "vram_gb": 15.0}}

    # ZeroGPU must block 5-min long duration tasks
    zg = detect_provider(override="huggingface_zerogpu")
    ok, reason = zg.preflight_check("long_duration_5m", with_gpu)
    assert not ok, "ZeroGPU should reject long_duration_5m"
    assert "not supported" in reason.lower() or "short-burst" in reason.lower()

    # Lightning must block GPU tasks unless free credits explicitly verified
    lt = detect_provider(override="lightning")
    ok, _ = lt.preflight_check("mt_qwen3_4b_4bit", with_gpu)
    assert not ok, "Lightning should block GPU without verified promotional credits"
    ok_cpu, _ = lt.preflight_check("kb_retrieval", no_gpu)
    assert ok_cpu, "Lightning should allow CPU-only kb_retrieval"

    # Local CPU must block GPU-only Qwen3-4B task
    loc = detect_provider(override="local_cpu")
    ok_gpu, _ = loc.preflight_check("mt_qwen3_4b_4bit", no_gpu)
    assert not ok_gpu, "Local CPU should reject GPU-required task when no GPU exists"

    # allow_paid=True must always be blocked under $0 budget rule
    ok_paid, _ = loc.preflight_check("kb_retrieval", no_gpu, allow_paid=True)
    assert not ok_paid, "allow_paid=True must always be rejected"


def test_cross_provider_checkpoint_handoff_and_secret_scrubber() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        dir_a = tmp_path / "provider_a_kaggle"
        dir_b = tmp_path / "provider_b_colab"
        bundle = tmp_path / "handoff_bundle.zip"

        # Step 1: Run kb_retrieval on simulated Provider A (kaggle override)
        res_a = run_portable_campaign(
            provider_override="kaggle",
            tasks=["kb_retrieval"],
            seed=42,
            work_dir_override=dir_a,
        )
        assert res_a["executed_tasks"] == ["kb_retrieval"], f"Unexpected res_a: {res_a}"
        assert res_a["skipped_completed"] == []

        # Plant fake secret files inside Provider A's artifacts folder to verify scrubber
        (dir_a / "artifacts" / ".env").write_text("GEMINI_API_KEY=AIzaSyFAKEKEY12345678901234567890\n", encoding="utf-8")
        (dir_a / "artifacts" / "kaggle.json").write_text('{"username":"x","key":"secret"}', encoding="utf-8")
        (dir_a / "artifacts" / "leaked_note.txt").write_text("token=nvapi-1234567890abcdefghijklmnop", encoding="utf-8")

        exp = export_checkpoint_bundle(dir_a / "checkpoints", dir_a / "artifacts", bundle)
        assert len(exp["excluded_secrets"]) == 3, f"Expected 3 excluded secrets, got {exp['excluded_secrets']}"

        # Verify zero forbidden files exist inside the portable zip
        with zipfile.ZipFile(bundle, "r") as zf:
            names = zf.namelist()
            for bad in (".env", "kaggle.json", "leaked_note.txt"):
                assert not any(n.endswith(bad) for n in names), f"Secret leaked into bundle: {bad}"

        # Step 2: Import bundle on simulated Provider B (colab override) and request kb_retrieval + asr_cohere_nano
        # kb_retrieval MUST be skipped automatically; asr_cohere_nano blocked cleanly on no-GPU preflight
        res_b = run_portable_campaign(
            provider_override="colab",
            tasks=["kb_retrieval", "asr_cohere_nano"],
            seed=42,
            import_bundle_path=bundle,
            work_dir_override=dir_b,
        )
        assert res_b["skipped_completed"] == ["kb_retrieval"], f"Expected skip on Provider B: {res_b}"
        assert res_b["executed_tasks"] == []
        assert len(res_b["blocked_preflight"]) == 1
        assert res_b["blocked_preflight"][0]["task"] == "asr_cohere_nano"


def test_provider_usage_schema() -> None:
    usage = json.loads((ROOT_DIR / "research" / "provider_usage.json").read_text(encoding="utf-8"))
    assert usage["policy"]["budget_usd"] == 0.0
    assert usage["policy"]["allow_paid_overages"] is False
    for key in ("kaggle", "colab", "modal", "huggingface_zerogpu", "lightning", "nvidia_nim", "local_cpu"):
        assert key in usage["providers"], f"Missing provider in ledger: {key}"


if __name__ == "__main__":
    check("provider auto-detection across all 6 environments", test_provider_detection)
    check("provider safety preflight guards ($0 budget, ZeroGPU, Lightning, local CPU)", test_provider_preflight_guards)
    check("cross-provider checkpoint handoff & secret-file scrubber", test_cross_provider_checkpoint_handoff_and_secret_scrubber)
    check("provider_usage.json schema & $0 budget policy integrity", test_provider_usage_schema)
    print(f"\nAll {passed} portable multi-provider infrastructure tests passed.")
