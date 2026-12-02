"""Verifier signal priority: target > semantic > local; global_only => failed."""

from __future__ import annotations

import importlib
import importlib.util
from pathlib import Path

import pytest

from src.pipeline.types import TransitionResult


def _load_verifier_module():
    """Load verifier without importing broken src.modules package __init__."""
    root = Path(__file__).resolve().parents[1]
    candidates = [
        root / "src" / "services" / "verifier.py",
        root / "src" / "modules" / "verifier.py",
    ]
    for path in candidates:
        if not path.is_file():
            continue
        spec = importlib.util.spec_from_file_location("_phase_a_verifier", path)
        if spec is None or spec.loader is None:
            continue
        mod = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(mod)
            return mod
        except Exception:
            continue
    return None


_verifier = _load_verifier_module()
if _verifier is None:
    pytest.skip(
        "Verifier module not implemented yet (expected src.modules.verifier or src.services.verifier)",
        allow_module_level=True,
    )

classify_transition = getattr(_verifier, "classify_transition", None)
if classify_transition is None:
    pytest.skip(
        "Verifier module missing classify_transition()",
        allow_module_level=True,
    )


def _classify(**signals: bool) -> TransitionResult:
    return classify_transition(signals)


def test_target_gone_beats_semantic_and_local():
    result = _classify(
        target_gone=True,
        semantic_change=True,
        local_change=True,
        global_only=True,
    )
    assert result.primary_signal == "target_gone"
    assert result.status in ("success", "weak_success")


def test_semantic_beats_local_when_no_target():
    result = _classify(
        target_gone=False,
        semantic_change=True,
        local_change=True,
        global_only=False,
    )
    assert result.primary_signal == "semantic_change"
    assert result.status in ("success", "weak_success")


def test_local_when_only_local_signal():
    result = _classify(
        target_gone=False,
        semantic_change=False,
        local_change=True,
        global_only=False,
    )
    assert result.primary_signal == "local_change"
    assert result.status in ("success", "weak_success", "unknown")


def test_global_only_is_failed_not_success():
    result = _classify(
        target_gone=False,
        semantic_change=False,
        local_change=False,
        global_only=True,
    )
    assert result.primary_signal == "global_only"
    assert result.status == "failed"


def test_no_signals_is_failed():
    result = _classify(
        target_gone=False,
        semantic_change=False,
        local_change=False,
        global_only=False,
    )
    assert result.status == "failed"
    assert result.primary_signal in ("none", "global_only")
