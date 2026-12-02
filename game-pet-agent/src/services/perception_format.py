"""Format screen elements as Top-N text for Reasoner input."""

from __future__ import annotations

from pipeline.types import MAX_ELEMENTS_FOR_REASONER, ScreenElement

TOP_N = MAX_ELEMENTS_FOR_REASONER


def format_elements_top20(elements: list[ScreenElement], *, top_n: int = TOP_N) -> str:
    """Return text block of top-N elements sorted by confidence."""
    ranked = sorted(elements, key=lambda e: e.confidence, reverse=True)[:top_n]
    if not ranked:
        return "(no UI elements detected)"

    lines = [f"UI Elements (Top {len(ranked)} by confidence):"]
    for elem in ranked:
        disp = elem.display_id or "?"
        sid = elem.stable_id
        label = elem.label or "(no label)"
        stype = elem.semantic_type or "other"
        x, y, w, h = elem.bbox
        cx = x + w // 2
        cy = y + h // 2
        lines.append(
            f"  [{disp}] stable_id={sid} type={stype} label={label!r} "
            f"bbox=({x},{y},{w},{h}) center=({cx},{cy}) conf={elem.confidence:.2f} src={elem.source}"
        )
    return "\n".join(lines)


def select_top20(elements: list[ScreenElement], *, top_n: int = TOP_N) -> list[ScreenElement]:
    return sorted(elements, key=lambda e: e.confidence, reverse=True)[:top_n]
