"""Verifier — semantic-priority transition validation after Executor clicks."""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Any, Callable, Protocol

from PIL import Image

from pipeline.types import (
    CaptureMeta,
    CaptureResult,
    ScreenElement,
    TrackedElement,
    TransitionResult,
    VerifierConfig,
)
from services.ocr_provider import run_ocr

logger = logging.getLogger(__name__)

LOCAL_CHANGE_THRESHOLD = 0.08
SEMANTIC_MIN_NEW_TOKENS = 1


class CaptureFn(Protocol):
    def __call__(self) -> CaptureResult: ...


def _image_hash(image: Image.Image) -> str:
    thumb = image.convert("L").resize((64, 64), Image.Resampling.BILINEAR)
    return hashlib.sha256(thumb.tobytes()).hexdigest()


def _crop_bbox(image: Image.Image, bbox: tuple[int, int, int, int]) -> Image.Image:
    x, y, w, h = bbox
    x2 = min(image.width, x + w)
    y2 = min(image.height, y + h)
    x = max(0, x)
    y = max(0, y)
    if x2 <= x or y2 <= y:
        return image.crop((0, 0, 1, 1))
    return image.crop((x, y, x2, y2))


def _hash_diff_ratio(a: str, b: str) -> float:
    if a == b:
        return 0.0
    return 1.0


def _ocr_text_set(image: Image.Image) -> set[str]:
    tokens: set[str] = set()
    for cand in run_ocr(image):
        if cand.label:
            for part in cand.label.split():
                part = part.strip()
                if part:
                    tokens.add(part)
    return tokens


def classify_transition(signals: dict[str, bool]) -> TransitionResult:
    """
    Map raw boolean signals to TransitionResult using v3 priority chain.

    Order: target_gone > semantic_change > local_change > global_hash (global_only).
    global_only alone is never success.
    """
    target_gone = bool(signals.get("target_gone"))
    semantic_change = bool(signals.get("semantic_change"))
    local_change = bool(signals.get("local_change") or signals.get("local_changed"))
    global_hash_changed = bool(
        signals.get("global_hash_changed") or signals.get("global_only")
    )

    normalized = {
        "target_gone": target_gone,
        "semantic_change": semantic_change,
        "local_change": local_change,
        "global_hash_changed": global_hash_changed,
    }

    if target_gone:
        return TransitionResult(
            status="success",
            primary_signal="target_gone",
            signals=normalized,
            note="目标元素消失或不可追踪",
        )
    if semantic_change:
        return TransitionResult(
            status="success",
            primary_signal="semantic_change",
            signals=normalized,
            note="OCR/语义文本发生变化",
        )
    if local_change:
        return TransitionResult(
            status="weak_success",
            primary_signal="local_change",
            signals=normalized,
            note="目标区域像素变化，语义未确认",
        )
    if global_hash_changed:
        return TransitionResult(
            status="failed",
            primary_signal="global_only",
            signals=normalized,
            note="仅全局画面变化，不足以判定成功",
        )
    return TransitionResult(
        status="failed",
        primary_signal="none",
        signals=normalized,
        note="未检测到有效状态转移",
    )


class VerifyContext:
    """Before/after state for one click verification."""

    def __init__(
        self,
        target_stable_id: str,
        target_bbox: tuple[int, int, int, int] | None = None,
        before_image: Image.Image | None = None,
        after_image: Image.Image | None = None,
        before_meta: CaptureMeta | None = None,
        after_meta: CaptureMeta | None = None,
        previous_tracked: list[TrackedElement] | None = None,
        current_elements: list[ScreenElement] | None = None,
        current_tracked: list[TrackedElement] | None = None,
    ) -> None:
        self.target_stable_id = target_stable_id
        self.target_bbox = target_bbox
        self.before_image = before_image
        self.after_image = after_image
        self.before_meta = before_meta
        self.after_meta = after_meta
        self.previous_tracked = previous_tracked or []
        self.current_elements = current_elements or []
        self.current_tracked = current_tracked or []


class Verifier:
    """Run timed capture + signal detection + priority classification."""

    def __init__(
        self,
        config: VerifierConfig | None = None,
        capture_fn: CaptureFn | None = None,
    ) -> None:
        self.config = config or VerifierConfig()
        self._capture_fn = capture_fn

    def compute_signals(self, ctx: VerifyContext) -> dict[str, bool]:
        signals = {
            "target_gone": False,
            "semantic_change": False,
            "local_change": False,
            "global_hash_changed": False,
        }

        sid = ctx.target_stable_id
        current_ids = {e.stable_id for e in ctx.current_elements}
        prev_had_target = any(t.stable_id == sid for t in ctx.previous_tracked)
        if prev_had_target and sid not in current_ids:
            signals["target_gone"] = True

        if ctx.before_image is not None and ctx.after_image is not None:
            before_global = _image_hash(ctx.before_image)
            after_global = _image_hash(ctx.after_image)
            signals["global_hash_changed"] = before_global != after_global

            before_tokens = _ocr_text_set(ctx.before_image)
            after_tokens = _ocr_text_set(ctx.after_image)
            new_tokens = after_tokens - before_tokens
            removed_tokens = before_tokens - after_tokens
            if len(new_tokens) >= SEMANTIC_MIN_NEW_TOKENS or len(removed_tokens) >= SEMANTIC_MIN_NEW_TOKENS:
                signals["semantic_change"] = True

            bbox = ctx.target_bbox
            if bbox is None:
                for elem in ctx.current_elements + [
                    ScreenElement(
                        display_id="",
                        stable_id=t.stable_id,
                        bbox=t.bbox or (0, 0, 1, 1),
                        label=t.label,
                        semantic_type=t.semantic_type,
                    )
                    for t in ctx.previous_tracked
                    if t.stable_id == sid and t.bbox
                ]:
                    if elem.stable_id == sid:
                        bbox = elem.bbox
                        break
            if bbox is not None:
                before_crop = _crop_bbox(ctx.before_image, bbox)
                after_crop = _crop_bbox(ctx.after_image, bbox)
                if _hash_diff_ratio(_image_hash(before_crop), _image_hash(after_crop)) > 0:
                    signals["local_change"] = True

        return signals

    def verify_after_click(
        self,
        ctx: VerifyContext,
        *,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> TransitionResult:
        """Wait, capture after-image, compute signals, classify with retry."""
        wait_total = 0.0
        attempts = 0
        result: TransitionResult | None = None

        for attempt in range(1, self.config.max_attempts + 1):
            wait_sec = (
                self.config.first_wait_sec
                if attempt == 1
                else self.config.retry_wait_sec
            )
            sleep_fn(wait_sec)
            wait_total += wait_sec
            attempts = attempt

            if self._capture_fn is not None:
                after = self._capture_fn()
                ctx.after_image = after.analysis_image
                ctx.after_meta = after.meta

            signals = self.compute_signals(ctx)
            result = classify_transition(signals)
            result.attempts = attempts
            result.wait_total_sec = wait_total

            if result.status != "unknown":
                break

        if result is None:
            result = TransitionResult(
                status="failed",
                primary_signal="none",
                note="verify produced no result",
                attempts=attempts,
                wait_total_sec=wait_total,
            )
        elif result.status == "unknown":
            result.status = "failed"
            result.note = (result.note + "；二次仍为 unknown，保守判 failed").strip("；")

        logger.info(
            "[VER] status=%s primary=%s attempts=%s wait=%.2fs",
            result.status,
            result.primary_signal,
            result.attempts,
            result.wait_total_sec,
        )
        return result

    def verify_from_signals(self, signals: dict[str, bool]) -> TransitionResult:
        """Classify precomputed signals (for unit tests and offline replay)."""
        return classify_transition(signals)

    def to_dict(self, result: TransitionResult) -> dict[str, Any]:
        return result.to_dict()
