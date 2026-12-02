"""Phase A Grounding loop: Capture → Perception → Human/Auto → Executor → Verifier."""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

from PIL import Image

from modules.executor import ExecuteResult, Executor, ExecutorCommand
from modules.perception import PerceptionModule, PerceptionResult, VlmConfig
from modules.verifier import Verifier, VerifyContext
from pipeline.types import CaptureMeta, CaptureResult, ScreenElement, TransitionResult
from services.action_budget import ActionBudget
from services.capture import CaptureService
from services.grounding_trace import GroundingTrace
from services.ocr_provider import jpeg_bytes_to_image

logger = logging.getLogger(__name__)

SelectionMode = Literal["human", "auto", "none"]


@dataclass
class GroundingLoopConfig:
    api_key: str = ""
    model: str = "deepseek-ai/deepseek-vl2"
    vlm_enabled: bool = True
    skip_vlm: bool = False
    selection_mode: SelectionMode = "human"
    auto_stable_id: str = ""
    target_window_keyword: str = ""
    require_focus: bool = True
    interval_sec: float = 3.0
    max_rounds: int = 200
    substep_delay_sec: float = 0.35


@dataclass
class GroundingRoundResult:
    round_number: int
    capture: CaptureResult
    perception: PerceptionResult
    selected_stable_id: str | None = None
    execute_results: list[ExecuteResult] = field(default_factory=list)
    transition: TransitionResult | None = None
    budget_blocked: bool = False
    round_dir: str = ""
    error: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "round_number": self.round_number,
            "elements_count": len(self.perception.elements),
            "selected_stable_id": self.selected_stable_id,
            "execute_results": [r.to_dict() for r in self.execute_results],
            "transition": self.transition.to_dict() if self.transition else None,
            "budget_blocked": self.budget_blocked,
            "round_dir": self.round_dir,
            "error": self.error,
        }


@dataclass
class GroundingLoopCallbacks:
    """UI / CLI hooks; defaults are no-op except stop check."""

    on_log: Callable[[str, str], None] | None = None
    on_status: Callable[[str], None] | None = None
    on_perception_ready: Callable[[PerceptionResult, bytes], None] | None = None
    select_click_target: Callable[[PerceptionResult], str | None] | None = None
    should_stop: Callable[[], bool] | None = None

    def log(self, level: str, message: str) -> None:
        if self.on_log:
            self.on_log(level, message)
        logger.info("[%s] %s", level, message)

    def status(self, message: str) -> None:
        if self.on_status:
            self.on_status(message)

    def stopped(self) -> bool:
        return bool(self.should_stop and self.should_stop())


class GroundingLoop:
    """Orchestrate one grounding round and optional continuous loop."""

    def __init__(
        self,
        config: GroundingLoopConfig | None = None,
        callbacks: GroundingLoopCallbacks | None = None,
        *,
        capture_service: CaptureService | None = None,
        perception: PerceptionModule | None = None,
        executor: Executor | None = None,
        verifier: Verifier | None = None,
        budget: ActionBudget | None = None,
        trace: GroundingTrace | None = None,
    ) -> None:
        self.config = config or GroundingLoopConfig()
        self.callbacks = callbacks or GroundingLoopCallbacks()
        self.capture_service = capture_service or CaptureService()
        self.budget = budget or ActionBudget()
        self.trace = trace or GroundingTrace()

        vlm_cfg = VlmConfig(
            api_key=self.config.api_key,
            model=self.config.model,
            enabled=self.config.vlm_enabled,
        )
        self.perception = perception or PerceptionModule(vlm_config=vlm_cfg)
        self.executor = executor or Executor(
            budget=self.budget,
            target_window_keyword=self.config.target_window_keyword,
            require_focus=self.config.require_focus,
        )
        self.verifier = verifier or Verifier(capture_fn=self.capture_service.capture)
        self._round_number = 0
        self._previous_tracked: list = []

    def reset(self) -> None:
        self._round_number = 0
        self._previous_tracked.clear()
        self.perception.reset_tracking()
        self.budget = ActionBudget()
        self.executor.budget = self.budget

    def _resolve_target(
        self,
        perception_result: PerceptionResult,
    ) -> str | None:
        mode = self.config.selection_mode
        if mode == "none":
            return None
        if mode == "auto":
            if self.config.auto_stable_id:
                return self.config.auto_stable_id
            for elem in perception_result.elements:
                if (elem.semantic_type or "") == "button":
                    return elem.stable_id
            return perception_result.elements[0].stable_id if perception_result.elements else None
        if self.callbacks.select_click_target:
            return self.callbacks.select_click_target(perception_result)
        return None

    def _write_round_artifacts(
        self,
        capture: CaptureResult,
        perception_result: PerceptionResult,
        *,
        execute_results: list[ExecuteResult] | None = None,
        transition: TransitionResult | None = None,
    ) -> str:
        self.trace.write_capture(capture, save_analysis_jpg=True)
        marked_path = self.trace.round_dir / "marked.jpg"
        marked_path.write_bytes(perception_result.marked_jpeg)

        perception_payload = {
            "round_number": perception_result.round_number,
            "scene_summary": perception_result.scene_summary,
            "elements": self.perception.elements_as_json(perception_result),
            "top20_text": perception_result.top20_text,
            "candidates_raw": perception_result.candidates_raw,
            "match_log": perception_result.match_log,
        }
        self.trace.write_json("perception.json", perception_payload)
        self.trace.append_module_log(
            "PER",
            f"elements={len(perception_result.elements)}",
            {"round": perception_result.round_number},
        )

        if execute_results is not None:
            self.trace.write_json(
                "execute.json",
                {"results": [r.to_dict() for r in execute_results]},
            )
            for result in execute_results:
                self.trace.append_module_log(
                    "EXE",
                    f"{result.action} → {result.status}",
                    result.to_dict(),
                )

        if transition is not None:
            self.trace.write_json("verify.json", transition.to_dict())
            self.trace.append_module_log(
                "VER",
                f"status={transition.status} primary={transition.primary_signal}",
                transition.to_dict(),
            )
            self.budget.record_transition(transition.status)

        self.trace.write_json("budget.json", self.budget.to_dict())
        self.trace.append_module_log("BUDGET", "round snapshot", self.budget.to_dict())

        return str(self.trace.round_dir)

    def run_single_round(
        self,
        *,
        round_number: int | None = None,
        skip_click: bool = False,
    ) -> GroundingRoundResult:
        """One full CAP→PER→(select)→EXE→VER cycle with trace artifacts."""
        if round_number is None:
            self._round_number += 1
            round_number = self._round_number
        else:
            self._round_number = round_number

        self.budget.reset_round()
        self.callbacks.status(f"Round {round_number}: capturing…")
        self.callbacks.log("CAP", f"Round {round_number} capture start")

        capture = self.capture_service.capture()
        before_image = jpeg_bytes_to_image(capture.jpeg_bytes)

        self.callbacks.status(f"Round {round_number}: perceiving…")
        self.callbacks.log("PER", f"Round {round_number} perception start")

        try:
            perception_result = self.perception.run(
                capture,
                round_number=round_number,
                skip_vlm=self.config.skip_vlm,
            )
        except Exception as err:
            self.callbacks.log("ERROR", f"Perception failed: {err}")
            empty = PerceptionResult(
                elements=[],
                top20_text="",
                marked_jpeg=capture.jpeg_bytes,
                candidates_raw={},
                round_number=round_number,
            )
            round_dir = self._write_round_artifacts(capture, empty)
            self.trace.next_round()
            return GroundingRoundResult(
                round_number=round_number,
                capture=capture,
                perception=empty,
                round_dir=round_dir,
                error=str(err),
            )

        if not perception_result.elements:
            self.callbacks.log("WARN", "Perception returned zero elements")

        if self.callbacks.on_perception_ready:
            self.callbacks.on_perception_ready(perception_result, perception_result.marked_jpeg)

        selected_id: str | None = None
        execute_results: list[ExecuteResult] = []
        transition: TransitionResult | None = None

        if not skip_click and not self.budget.should_block():
            selected_id = self._resolve_target(perception_result)
            if selected_id:
                self.callbacks.status(f"Round {round_number}: click {selected_id}")
                cmd = ExecutorCommand(action="click", stable_id=selected_id)
                execute_results = self.executor.execute_batch(
                    [cmd],
                    elements=perception_result.elements,
                    meta=capture.meta,
                    substep_delay_sec=self.config.substep_delay_sec,
                )

                click_ok = any(r.status == "ok" for r in execute_results)
                if click_ok:
                    target_elem = self.executor.find_element(
                        selected_id, perception_result.elements
                    )
                    target_bbox = target_elem.bbox if target_elem else None
                    ctx = VerifyContext(
                        target_stable_id=selected_id,
                        target_bbox=target_bbox,
                        before_image=before_image,
                        before_meta=capture.meta,
                        previous_tracked=list(self._previous_tracked),
                        current_elements=perception_result.elements,
                    )
                    self.callbacks.status(f"Round {round_number}: verifying…")
                    transition = self.verifier.verify_after_click(ctx)
                    if transition.status == "success":
                        self.budget.record_success_click(selected_id)
                    self.callbacks.log(
                        "VER",
                        f"status={transition.status} signal={transition.primary_signal}",
                    )
                elif execute_results and execute_results[0].status == "budget_blocked":
                    self.callbacks.log("WARN", execute_results[0].message)

        round_dir = self._write_round_artifacts(
            capture,
            perception_result,
            execute_results=execute_results or None,
            transition=transition,
        )

        self._previous_tracked = list(getattr(self.perception, "_tracked", []))
        self.trace.next_round()

        blocked = self.budget.should_block()
        if blocked:
            self.callbacks.log("WARN", f"Budget blocked: {self.budget.block_reason}")

        summary = (
            f"Round {round_number}: {len(perception_result.elements)} elements"
            + (f", click={selected_id}" if selected_id else ", no click")
            + (f", verify={transition.status}" if transition else "")
        )
        self.callbacks.status(summary)

        return GroundingRoundResult(
            round_number=round_number,
            capture=capture,
            perception=perception_result,
            selected_stable_id=selected_id,
            execute_results=execute_results,
            transition=transition,
            budget_blocked=blocked,
            round_dir=round_dir,
        )

    def run_loop(
        self,
        running_event: threading.Event,
        *,
        max_rounds: int | None = None,
    ) -> None:
        """Continuous grounding loop until stop, budget block, or max_rounds."""
        limit = max_rounds if max_rounds is not None else self.config.max_rounds
        interval = max(0.5, self.config.interval_sec)

        while running_event.is_set() and not self.callbacks.stopped():
            if self._round_number >= limit:
                self.callbacks.log("INFO", f"Reached max_rounds={limit}")
                break
            if self.budget.should_block():
                self.callbacks.log("WARN", f"Budget blocked: {self.budget.block_reason}")
                break

            try:
                result = self.run_single_round()
                if result.error:
                    self.callbacks.log("ERROR", result.error)
            except Exception as err:
                self.callbacks.log("ERROR", f"Round failed: {err}")

            slept = 0.0
            while running_event.is_set() and slept < interval and not self.callbacks.stopped():
                time.sleep(0.1)
                slept += 0.1
