"""Tests for element_tracker stable_id assignment."""

from __future__ import annotations

from pipeline.types import FusedElement, PROXIMITY_CENTER_PX, TrackedElement
from services.element_tracker import assign_stable_ids


def _fused(center: tuple[float, float], semantic_type: str = "button", label: str = "btn") -> FusedElement:
    cx, cy = int(center[0]), int(center[1])
    return FusedElement(
        bbox=(cx - 20, cy - 10, 40, 20),
        label=label,
        semantic_type=semantic_type,
        confidence=0.9,
        sources=["vlm"],
    )


def test_proximity_inherits_stable_id():
    prev = [
        TrackedElement(
            stable_id="el_abc12345",
            last_center=(100, 200),
            semantic_type="button",
            bbox=(80, 190, 40, 20),
            last_seen_round=1,
            label="start",
        )
    ]
    elements, _, log = assign_stable_ids([_fused((100, 200))], prev, round_number=2)
    assert elements[0].stable_id == "el_abc12345"
    assert log["el_abc12345"] == "proximity"


def test_hash_fallback_when_far():
    prev = [
        TrackedElement(
            stable_id="el_oldid01",
            last_center=(100, 200),
            semantic_type="button",
            bbox=(80, 190, 40, 20),
            last_seen_round=1,
        )
    ]
    far = (100 + PROXIMITY_CENTER_PX + 10, 200)
    elements, _, log = assign_stable_ids([_fused(far)], prev, round_number=2)
    assert elements[0].stable_id != "el_oldid01"
    assert log[elements[0].stable_id] == "hash_fallback"


def test_label_change_does_not_affect_proximity_match():
    prev = [
        TrackedElement(
            stable_id="el_stable1",
            last_center=(50, 50),
            semantic_type="button",
            bbox=(30, 40, 40, 20),
            last_seen_round=1,
            label="start game",
        )
    ]
    elements, _, _ = assign_stable_ids([_fused((52, 48), label="开始")], prev, round_number=2)
    assert elements[0].stable_id == "el_stable1"
