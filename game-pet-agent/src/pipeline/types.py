"""
Phase A shared types (v3 GUI Grounding plan).

Coordinate spaces:
  - screen: pyautogui pixel space (full display)
  - grab: ImageGrab region (usually full screen, origin grab_left/grab_top)
  - analysis: downscaled image sent to OCR/VLM; bbox in PerceptionCandidate uses this space

stable_id (element_tracker, Phase A-3):
  1. Proximity first: same semantic_type (or either is "other") and center distance
     <= PROXIMITY_CENTER_PX in analysis coords → inherit previous stable_id.
  2. Multiple matches → smallest distance; one-to-one pairing.
  3. Fallback: el_{short_hash(semantic_type + quantized_center)} — label NOT in hash.
  4. Missing prev match: keep TrackedElement up to TRACKED_RETENTION_ROUNDS for target_gone.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

# --- stable_id / fusion constants (v3 plan) ---
PROXIMITY_CENTER_PX = 40
PROXIMITY_IOU_MIN = 0.3
LABEL_SIMILARITY_MIN = 0.6
TRACKED_RETENTION_ROUNDS = 3

NMS_IOU_THRESHOLD = 0.5
CV_INTERIOR_STD_MAX = 15
CV_AREA_MIN_RATIO = 0.001
CV_AREA_MAX_RATIO = 0.30

MAX_ELEMENTS_FOR_REASONER = 20
DEFAULT_MAX_SCREENSHOT_LONG_EDGE = 1280

CandidateSource = Literal["ocr", "cv", "vlm", "fused"]
SemanticType = Literal["button", "input", "icon", "text", "other"]
TransitionStatus = Literal["success", "weak_success", "failed", "unknown"]
PrimarySignal = Literal[
    "target_gone",
    "semantic_change",
    "local_change",
    "global_only",
    "none",
]


@dataclass
class CaptureMeta:
    """Metadata for one capture; used to map analysis ↔ screen coordinates."""

    screen_w: int
    screen_h: int
    grab_left: int
    grab_top: int
    grab_w: int
    grab_h: int
    analysis_w: int
    analysis_h: int
    scale_x: float
    scale_y: float
    dpi_scale: float = 1.0
    captured_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    def to_dict(self) -> dict[str, Any]:
        return {
            "screen_w": self.screen_w,
            "screen_h": self.screen_h,
            "grab_left": self.grab_left,
            "grab_top": self.grab_top,
            "grab_w": self.grab_w,
            "grab_h": self.grab_h,
            "analysis_w": self.analysis_w,
            "analysis_h": self.analysis_h,
            "scale_x": self.scale_x,
            "scale_y": self.scale_y,
            "dpi_scale": self.dpi_scale,
            "captured_at": self.captured_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CaptureMeta:
        return cls(
            screen_w=int(data["screen_w"]),
            screen_h=int(data["screen_h"]),
            grab_left=int(data.get("grab_left", 0)),
            grab_top=int(data.get("grab_top", 0)),
            grab_w=int(data["grab_w"]),
            grab_h=int(data["grab_h"]),
            analysis_w=int(data["analysis_w"]),
            analysis_h=int(data["analysis_h"]),
            scale_x=float(data["scale_x"]),
            scale_y=float(data["scale_y"]),
            dpi_scale=float(data.get("dpi_scale", 1.0)),
            captured_at=str(data.get("captured_at", "")),
        )


@dataclass
class CaptureResult:
    """Screenshot packaged for perception and API."""

    meta: CaptureMeta
    jpeg_bytes: bytes
    analysis_image: Any = None
    analysis_image_path: str | None = None

    @property
    def analysis_b64(self) -> str:
        import base64

        return base64.b64encode(self.jpeg_bytes).decode("utf-8")


def analysis_point_to_screen(
    x: float, y: float, meta: CaptureMeta
) -> tuple[int, int]:
    """Map a point in analysis space to screen (pyautogui) pixels."""
    sx = meta.grab_left + int(round(x / meta.scale_x))
    sy = meta.grab_top + int(round(y / meta.scale_y))
    return sx, sy


def analysis_center_to_screen(
    bbox: tuple[int, int, int, int], meta: CaptureMeta
) -> tuple[int, int]:
    """Map bbox center (x, y, w, h) in analysis space to screen coordinates."""
    x, y, w, h = bbox
    cx = x + w / 2.0
    cy = y + h / 2.0
    return analysis_point_to_screen(cx, cy, meta)


def bbox_center(bbox: tuple[int, int, int, int]) -> tuple[float, float]:
    x, y, w, h = bbox
    return (x + w / 2.0, y + h / 2.0)


def center_distance(
    a: tuple[float, float], b: tuple[float, float]
) -> float:
    return ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5


def make_stable_id_fallback(
    semantic_type: str | None, center: tuple[float, float]
) -> str:
    """Hash fallback when proximity match fails; label is intentionally excluded."""
    qx = int(round(center[0] / 8)) * 8
    qy = int(round(center[1] / 8)) * 8
    st = semantic_type or "other"
    raw = f"{st}:{qx},{qy}"
    digest = hashlib.sha256(raw.encode()).hexdigest()[:8]
    return f"el_{digest}"


@dataclass
class PerceptionCandidate:
    """Unified perception output from OCR, CV, or VLM before fusion."""

    source: CandidateSource
    bbox: tuple[int, int, int, int]
    label: str | None = None
    semantic_type: str | None = None
    confidence: float = 0.0
    meta: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "source": self.source,
            "bbox": list(self.bbox),
            "label": self.label,
            "semantic_type": self.semantic_type,
            "confidence": self.confidence,
            "meta": self.meta,
        }


@dataclass
class ScreenElement:
    """Element with display id for Set-of-Mark (SOM); assigned per round."""

    display_id: str
    stable_id: str
    bbox: tuple[int, int, int, int]
    label: str | None = None
    semantic_type: str | None = None
    confidence: float = 0.0
    source: str = "fused"

    def to_dict(self) -> dict[str, Any]:
        cx, cy = bbox_center(self.bbox)
        return {
            "display_id": self.display_id,
            "stable_id": self.stable_id,
            "bbox": list(self.bbox),
            "center": [cx, cy],
            "label": self.label,
            "semantic_type": self.semantic_type,
            "confidence": self.confidence,
            "source": self.source,
        }


@dataclass
class FusedElement:
    """Post-fusion element; stable_id/display_id filled by element_tracker / SOM."""

    bbox: tuple[int, int, int, int]
    label: str | None = None
    semantic_type: str | None = None
    confidence: float = 0.0
    sources: list[str] = field(default_factory=list)
    stable_id: str | None = None
    display_id: str | None = None

    @property
    def center(self) -> tuple[float, float]:
        return bbox_center(self.bbox)

    def to_dict(self) -> dict[str, Any]:
        cx, cy = self.center
        return {
            "bbox": list(self.bbox),
            "center": [cx, cy],
            "label": self.label,
            "semantic_type": self.semantic_type,
            "confidence": self.confidence,
            "sources": self.sources,
            "stable_id": self.stable_id,
            "display_id": self.display_id,
        }


@dataclass
class TrackedElement:
    """Cross-round element with stable_id (proximity inheritance)."""

    stable_id: str
    last_center: tuple[int, int]
    semantic_type: str | None
    bbox: tuple[int, int, int, int] | None = None
    label: str | None = None
    last_seen_round: int = 0
    match_method: str = "proximity"

    def to_dict(self) -> dict[str, Any]:
        cx, cy = self.last_center
        out: dict[str, Any] = {
            "stable_id": self.stable_id,
            "center": [cx, cy],
            "semantic_type": self.semantic_type,
            "label": self.label,
            "last_seen_round": self.last_seen_round,
            "match_method": self.match_method,
        }
        if self.bbox is not None:
            out["bbox"] = list(self.bbox)
        return out


@dataclass
class VerifierConfig:
    """Verifier timing defaults (v3)."""

    first_wait_sec: float = 0.8
    retry_wait_sec: float = 0.5
    max_attempts: int = 2


@dataclass
class ActionBudgetConfig:
    """Action budget defaults (v3); checked before Executor runs commands."""

    max_same_action_retry: int = 3
    max_round_actions: int = 8
    max_idle_rounds: int = 5


@dataclass
class TransitionResult:
    """Verifier output for one click transition."""

    status: TransitionStatus
    primary_signal: PrimarySignal = "none"
    signals: dict[str, bool] = field(default_factory=dict)
    note: str = ""
    attempts: int = 1
    wait_total_sec: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "primary_signal": self.primary_signal,
            "signals": self.signals,
            "note": self.note,
            "attempts": self.attempts,
            "wait_total_sec": self.wait_total_sec,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TransitionResult:
        return cls(
            status=data["status"],
            primary_signal=data.get("primary_signal", "none"),
            signals=dict(data.get("signals", {})),
            note=str(data.get("note", "")),
            attempts=int(data.get("attempts", 1)),
            wait_total_sec=float(data.get("wait_total_sec", 0.0)),
        )


@dataclass
class PerceptionResult:
    """Full perception round output (OCR+CV+VLM → fuse → track → SOM)."""

    elements: list[FusedElement]
    top20_text: str
    marked_image: Any
    candidates_raw: dict[str, Any]
    round_number: int
    scene_summary: str = ""
