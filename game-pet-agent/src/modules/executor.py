"""Executor — stable_id to screen coordinates, budget checks, pyautogui input."""

from __future__ import annotations

import ctypes
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable

import pyautogui

from pipeline.types import CaptureMeta, ScreenElement, analysis_center_to_screen
from services.action_budget import ActionBudget

logger = logging.getLogger(__name__)

ALLOWED_ACTIONS = frozenset({"wait", "click", "click_id", "key", "type", "stop"})


@dataclass
class ExecutorCommand:
    action: str
    stable_id: str | None = None
    x: int | None = None
    y: int | None = None
    key: str | None = None
    text: str | None = None
    duration: float = 0.2
    reason: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ExecutorCommand:
        action = str(data.get("action", "wait")).lower().strip()
        if action == "click_id":
            action = "click"
        return cls(
            action=action,
            stable_id=data.get("stable_id") or data.get("click_id"),
            x=_safe_int(data.get("x")),
            y=_safe_int(data.get("y")),
            key=_safe_str(data.get("key")),
            text=_safe_str(data.get("text")),
            duration=_safe_float(data.get("duration"), 0.2),
            reason=_safe_str(data.get("reason")) or "",
        )


@dataclass
class ExecuteResult:
    status: str  # ok | skip | stop | budget_blocked
    action: str
    stable_id: str | None = None
    screen_xy: tuple[int, int] | None = None
    message: str = ""

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "status": self.status,
            "action": self.action,
            "message": self.message,
        }
        if self.stable_id:
            out["stable_id"] = self.stable_id
        if self.screen_xy:
            out["screen_xy"] = list(self.screen_xy)
        return out


def _safe_int(value: Any) -> int | None:
    try:
        if value is None or value == "":
            return None
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _safe_float(value: Any, default: float) -> float:
    try:
        if value is None or value == "":
            return default
        return max(0.0, min(5.0, float(value)))
    except (TypeError, ValueError):
        return default


def _safe_str(value: Any) -> str | None:
    if value is None:
        return None
    return str(value)


def get_foreground_window_title() -> str:
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return ""
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buff = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buff, length + 1)
    return buff.value.strip()


class Executor:
    """Execute grounding commands with budget gating and coordinate mapping."""

    def __init__(
        self,
        budget: ActionBudget | None = None,
        *,
        target_window_keyword: str = "",
        require_focus: bool = True,
        focus_checker: Callable[[], bool] | None = None,
        pause_sec: float = 0.1,
    ) -> None:
        self.budget = budget or ActionBudget()
        self.target_window_keyword = target_window_keyword
        self.require_focus = require_focus
        self._focus_checker = focus_checker
        pyautogui.FAILSAFE = True
        pyautogui.PAUSE = pause_sec

    def is_target_window_active(self) -> bool:
        if self._focus_checker is not None:
            return self._focus_checker()
        if not self.require_focus:
            return True
        keyword = self.target_window_keyword.strip()
        if not keyword:
            return False
        active = get_foreground_window_title()
        return bool(active) and keyword.lower() in active.lower()

    def find_element(
        self, stable_id: str, elements: list[ScreenElement]
    ) -> ScreenElement | None:
        for elem in elements:
            if elem.stable_id == stable_id:
                return elem
        return None

    def stable_id_to_screen(
        self,
        stable_id: str,
        elements: list[ScreenElement],
        meta: CaptureMeta,
    ) -> tuple[int, int] | None:
        elem = self.find_element(stable_id, elements)
        if elem is None:
            return None
        return analysis_center_to_screen(elem.bbox, meta)

    def execute_command(
        self,
        command: ExecutorCommand,
        *,
        elements: list[ScreenElement] | None = None,
        meta: CaptureMeta | None = None,
    ) -> ExecuteResult:
        action = command.action.lower()
        if action not in ALLOWED_ACTIONS:
            return ExecuteResult(
                status="skip",
                action=action,
                message=f"unsupported action: {action}",
            )

        allowed, reason = self.budget.can_execute(action, command.stable_id)
        if not allowed:
            logger.warning("[EXE] budget blocked: %s", reason)
            return ExecuteResult(
                status="budget_blocked",
                action=action,
                stable_id=command.stable_id,
                message=reason,
            )

        if action in ("click",) and command.stable_id:
            if elements is None or meta is None:
                return ExecuteResult(
                    status="skip",
                    action=action,
                    stable_id=command.stable_id,
                    message="click_id requires elements and CaptureMeta",
                )
            screen_xy = self.stable_id_to_screen(command.stable_id, elements, meta)
            if screen_xy is None:
                return ExecuteResult(
                    status="skip",
                    action=action,
                    stable_id=command.stable_id,
                    message=f"stable_id not found: {command.stable_id}",
                )
            if not self.is_target_window_active():
                return ExecuteResult(
                    status="skip",
                    action=action,
                    stable_id=command.stable_id,
                    screen_xy=screen_xy,
                    message="target window not active",
                )
            pyautogui.click(screen_xy[0], screen_xy[1])
            self.budget.record_action(action, command.stable_id)
            logger.info(
                "[EXE] click stable_id=%s screen=(%s,%s)",
                command.stable_id,
                screen_xy[0],
                screen_xy[1],
            )
            return ExecuteResult(
                status="ok",
                action=action,
                stable_id=command.stable_id,
                screen_xy=screen_xy,
                message="clicked",
            )

        if action == "click":
            if command.x is None or command.y is None:
                return ExecuteResult(status="skip", action=action, message="click missing x/y")
            if not self.is_target_window_active():
                return ExecuteResult(status="skip", action=action, message="target window not active")
            pyautogui.click(command.x, command.y)
            self.budget.record_action(action, command.stable_id)
            return ExecuteResult(
                status="ok",
                action=action,
                screen_xy=(command.x, command.y),
                message="clicked raw coords",
            )

        if action == "wait":
            time.sleep(max(0.2, command.duration))
            self.budget.record_action(action)
            return ExecuteResult(status="ok", action=action, message=f"wait {command.duration:.1f}s")

        if action == "key":
            if not command.key:
                return ExecuteResult(status="skip", action=action, message="key missing")
            if not self.is_target_window_active():
                return ExecuteResult(status="skip", action=action, message="target window not active")
            pyautogui.press(command.key)
            self.budget.record_action(action)
            return ExecuteResult(status="ok", action=action, message=f"key {command.key}")

        if action == "type":
            if not command.text:
                return ExecuteResult(status="skip", action=action, message="type missing text")
            if not self.is_target_window_active():
                return ExecuteResult(status="skip", action=action, message="target window not active")
            pyautogui.typewrite(command.text, interval=0.03)
            self.budget.record_action(action)
            return ExecuteResult(status="ok", action=action, message="typed")

        if action == "stop":
            return ExecuteResult(status="stop", action=action, message="stop requested")

        return ExecuteResult(status="skip", action=action, message="unhandled")

    def execute_batch(
        self,
        commands: list[ExecutorCommand],
        *,
        elements: list[ScreenElement] | None = None,
        meta: CaptureMeta | None = None,
        substep_delay_sec: float = 0.35,
    ) -> list[ExecuteResult]:
        results: list[ExecuteResult] = []
        for idx, cmd in enumerate(commands):
            if self.budget.should_block():
                results.append(
                    ExecuteResult(
                        status="budget_blocked",
                        action=cmd.action,
                        stable_id=cmd.stable_id,
                        message=self.budget.block_reason or "budget blocked",
                    )
                )
                break
            result = self.execute_command(cmd, elements=elements, meta=meta)
            results.append(result)
            if result.status in ("stop", "budget_blocked"):
                break
            if (
                idx < len(commands) - 1
                and result.status == "ok"
                and cmd.action not in ("stop",)
            ):
                time.sleep(substep_delay_sec)
        return results
