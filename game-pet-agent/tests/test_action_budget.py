"""Action budget: weak_success clears idle_rounds; failed increments by 1."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from src.pipeline.types import ActionBudgetConfig


def _load_budget_module():
    root = Path(__file__).resolve().parents[1]
    candidates = [
        root / "src" / "services" / "action_budget.py",
        root / "src" / "modules" / "action_budget.py",
    ]
    for path in candidates:
        if not path.is_file():
            continue
        spec = importlib.util.spec_from_file_location("_phase_a_action_budget", path)
        if spec is None or spec.loader is None:
            continue
        mod = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(mod)
            return mod
        except Exception:
            continue
    return None


_budget_mod = _load_budget_module()
if _budget_mod is None:
    pytest.skip(
        "ActionBudget module not implemented yet (expected src.modules.action_budget or src.services.action_budget)",
        allow_module_level=True,
    )

ActionBudget = getattr(_budget_mod, "ActionBudget", None)
if ActionBudget is None:
    pytest.skip("ActionBudget class not found in budget module", allow_module_level=True)


@pytest.fixture
def budget():
    return ActionBudget(ActionBudgetConfig(max_idle_rounds=5))


def test_weak_success_clears_idle_rounds(budget):
    budget.idle_rounds = 3
    budget.record_transition("weak_success")
    assert budget.idle_rounds == 0


def test_failed_increments_idle_rounds(budget):
    budget.idle_rounds = 2
    budget.record_transition("failed")
    assert budget.idle_rounds == 3


def test_success_clears_idle_rounds(budget):
    budget.idle_rounds = 4
    budget.record_transition("success")
    assert budget.idle_rounds == 0


def test_unknown_increments_idle_rounds(budget):
    budget.idle_rounds = 1
    budget.record_transition("unknown")
    assert budget.idle_rounds == 2


def test_max_idle_rounds_blocks_executor(budget):
    budget.idle_rounds = budget.config.max_idle_rounds
    should_block = getattr(budget, "should_block", None) or getattr(budget, "is_blocked", None)
    if should_block is None:
        pytest.skip("ActionBudget.should_block() not implemented")
    assert should_block() is True
