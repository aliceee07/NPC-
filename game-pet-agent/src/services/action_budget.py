"""Action budget — prevents infinite retry loops before Executor runs commands."""

from __future__ import annotations

import logging
from typing import Any

from pipeline.types import ActionBudgetConfig, TransitionStatus

logger = logging.getLogger(__name__)


class ActionBudget:
    """Track same-action retries, per-round actions, and idle rounds."""

    def __init__(self, config: ActionBudgetConfig | None = None) -> None:
        self.config = config or ActionBudgetConfig()
        self.idle_rounds = 0
        self.round_actions = 0
        self.same_action_counts: dict[str, int] = {}
        self.last_click_stable_id: str | None = None
        self.blocked = False
        self.block_reason = ""

    def reset_round(self) -> None:
        """Reset per-round counters at the start of a new command batch."""
        self.round_actions = 0

    def record_transition(self, status: str | TransitionStatus) -> None:
        """Update idle_rounds from Verifier outcome."""
        if status in ("success", "weak_success"):
            self.idle_rounds = 0
        elif status in ("failed", "unknown"):
            self.idle_rounds += 1
        if self.idle_rounds >= self.config.max_idle_rounds:
            self._set_blocked(
                f"idle_rounds={self.idle_rounds} >= max={self.config.max_idle_rounds}"
            )

    def should_block(self) -> bool:
        """True when budget limits require stopping further execution."""
        return self.blocked or self.idle_rounds >= self.config.max_idle_rounds

    def is_blocked(self) -> bool:
        """Alias for should_block()."""
        return self.should_block()

    def _action_key(self, action: str, stable_id: str | None) -> str:
        sid = stable_id or ""
        return f"{action}:{sid}"

    def can_execute(self, action: str, stable_id: str | None = None) -> tuple[bool, str]:
        """Check budget before Executor runs one command."""
        if self.should_block():
            return False, self.block_reason or "budget blocked"

        if self.round_actions >= self.config.max_round_actions:
            reason = (
                f"round_actions={self.round_actions} >= "
                f"max={self.config.max_round_actions}"
            )
            self._set_blocked(reason)
            return False, reason

        if action in ("click", "click_id") and stable_id:
            key = self._action_key("click", stable_id)
            count = self.same_action_counts.get(key, 0)
            if count >= self.config.max_same_action_retry:
                reason = (
                    f"same_action_retry={count} >= "
                    f"max={self.config.max_same_action_retry} for {stable_id}"
                )
                self._set_blocked(reason)
                return False, reason

        return True, ""

    def record_action(self, action: str, stable_id: str | None = None) -> None:
        """Increment counters after a command is executed."""
        self.round_actions += 1
        if action in ("click", "click_id") and stable_id:
            key = self._action_key("click", stable_id)
            self.same_action_counts[key] = self.same_action_counts.get(key, 0) + 1
            if stable_id != self.last_click_stable_id:
                self.last_click_stable_id = stable_id
        logger.info(
            "[BUDGET] action=%s stable_id=%s round_actions=%s idle_rounds=%s",
            action,
            stable_id,
            self.round_actions,
            self.idle_rounds,
        )

    def record_success_click(self, stable_id: str | None) -> None:
        """Clear same-action retry counter when click clearly succeeded."""
        if stable_id:
            key = self._action_key("click", stable_id)
            self.same_action_counts.pop(key, None)

    def _set_blocked(self, reason: str) -> None:
        self.blocked = True
        self.block_reason = reason
        logger.warning("[BUDGET] blocked: %s", reason)

    def to_dict(self) -> dict[str, Any]:
        return {
            "idle_rounds": self.idle_rounds,
            "round_actions": self.round_actions,
            "same_action_counts": dict(self.same_action_counts),
            "blocked": self.blocked,
            "block_reason": self.block_reason,
            "config": {
                "max_same_action_retry": self.config.max_same_action_retry,
                "max_round_actions": self.config.max_round_actions,
                "max_idle_rounds": self.config.max_idle_rounds,
            },
        }
