"""Tests for perception_format Top20."""

from __future__ import annotations

from pipeline.types import MAX_ELEMENTS_FOR_REASONER, ScreenElement
from services.perception_format import format_elements_top20, select_top20


def _make_element(conf: float, idx: int) -> ScreenElement:
    return ScreenElement(
        display_id=str(idx),
        stable_id=f"el_{idx}",
        bbox=(idx * 10, 0, 40, 20),
        label=f"elem{idx}",
        semantic_type="button",
        confidence=conf,
        source="fused",
    )


def test_top20_limits_count():
    elements = [_make_element(1.0 - i * 0.01, i) for i in range(30)]
    top = select_top20(elements)
    assert len(top) == MAX_ELEMENTS_FOR_REASONER


def test_format_includes_stable_id():
    elements = [_make_element(0.95, 1)]
    text = format_elements_top20(elements)
    assert "stable_id=el_1" in text
    assert "Top 1" in text
