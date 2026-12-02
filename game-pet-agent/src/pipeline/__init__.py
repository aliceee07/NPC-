"""Pipeline types and orchestration (Phase A)."""

from pipeline.types import (
    ActionBudgetConfig,
    CaptureMeta,
    CaptureResult,
    FusedElement,
    PerceptionCandidate,
    PerceptionResult,
    ScreenElement,
    TrackedElement,
    TransitionResult,
    VerifierConfig,
    analysis_center_to_screen,
    analysis_point_to_screen,
)

__all__ = [
    "ActionBudgetConfig",
    "CaptureMeta",
    "CaptureResult",
    "FusedElement",
    "PerceptionCandidate",
    "PerceptionResult",
    "ScreenElement",
    "TrackedElement",
    "TransitionResult",
    "VerifierConfig",
    "analysis_center_to_screen",
    "analysis_point_to_screen",
]
