"""Cross-round stable_id assignment — proximity first, hash fallback."""

from __future__ import annotations

import logging

from pipeline.types import (
    FusedElement,
    PROXIMITY_CENTER_PX,
    ScreenElement,
    TRACKED_RETENTION_ROUNDS,
    TrackedElement,
    center_distance,
    make_stable_id_fallback,
)

logger = logging.getLogger(__name__)


def _semantic_compatible(a: str | None, b: str | None) -> bool:
    if not a or not b:
        return True
    if a == "other" or b == "other":
        return True
    return a == b


def assign_stable_ids(
    fused: list[FusedElement],
    previous: list[TrackedElement],
    round_number: int,
) -> tuple[list[ScreenElement], list[TrackedElement], dict[str, str]]:
    """Convert fused elements to ScreenElements with stable_id (proximity first)."""
    available_prev = list(previous)
    match_log: dict[str, str] = {}
    screen_elements: list[ScreenElement] = []

    for elem in fused:
        best_idx: int | None = None
        best_dist = float("inf")
        for idx, prev in enumerate(available_prev):
            if not _semantic_compatible(elem.semantic_type, prev.semantic_type):
                continue
            dist = center_distance(elem.center, prev.last_center)
            if dist <= PROXIMITY_CENTER_PX and dist < best_dist:
                best_dist = dist
                best_idx = idx

        if best_idx is not None:
            prev = available_prev.pop(best_idx)
            stable_id = prev.stable_id
            method = "proximity"
        else:
            stable_id = make_stable_id_fallback(elem.semantic_type, elem.center)
            method = "hash_fallback"

        match_log[stable_id] = method
        screen_elements.append(
            ScreenElement(
                display_id="",
                stable_id=stable_id,
                bbox=elem.bbox,
                label=elem.label,
                semantic_type=elem.semantic_type,
                confidence=elem.confidence,
                source="fused",
            )
        )

    matched_ids = {e.stable_id for e in screen_elements}
    new_tracked: list[TrackedElement] = []
    for se in screen_elements:
        cx = se.bbox[0] + se.bbox[2] // 2
        cy = se.bbox[1] + se.bbox[3] // 2
        new_tracked.append(
            TrackedElement(
                stable_id=se.stable_id,
                last_center=(cx, cy),
                semantic_type=se.semantic_type,
                bbox=se.bbox,
                label=se.label,
                last_seen_round=round_number,
                match_method=match_log.get(se.stable_id, "hash_fallback"),
            )
        )

    for prev in available_prev:
        if round_number - prev.last_seen_round <= TRACKED_RETENTION_ROUNDS:
            if prev.stable_id not in matched_ids:
                new_tracked.append(prev)

    logger.info(
        "[PER] stable_id: %d elements (%d proximity, %d hash)",
        len(screen_elements),
        sum(1 for v in match_log.values() if v == "proximity"),
        sum(1 for v in match_log.values() if v == "hash_fallback"),
    )
    return screen_elements, new_tracked, match_log
