"""Perception candidate fusion — NMS + CV filtering."""

from __future__ import annotations

import logging

from pipeline.types import (
    FusedElement,
    NMS_IOU_THRESHOLD,
    PerceptionCandidate,
)
from services.cv_heuristic import INTERIOR_STD_MAX, interior_std, passes_area_filter

logger = logging.getLogger(__name__)


def compute_iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ax2, ay2 = ax + aw, ay + ah
    bx2, by2 = bx + bw, by + bh

    ix1, iy1 = max(ax, bx), max(ay, by)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0

    inter = (ix2 - ix1) * (iy2 - iy1)
    union = aw * ah + bw * bh - inter
    if union <= 0:
        return 0.0
    return inter / union


def _pick_bbox(candidates: list[PerceptionCandidate]) -> tuple[int, int, int, int]:
    ocr = [c for c in candidates if c.source == "ocr"]
    if ocr:
        return max(ocr, key=lambda c: c.confidence).bbox
    return max(candidates, key=lambda c: c.confidence).bbox


def _pick_label(candidates: list[PerceptionCandidate]) -> str | None:
    vlm = [c for c in candidates if c.source == "vlm" and c.label]
    if vlm:
        return vlm[0].label
    ocr = [c for c in candidates if c.source == "ocr" and c.label]
    if ocr:
        return ocr[0].label
    labeled = [c for c in candidates if c.label]
    return labeled[0].label if labeled else None


def _pick_semantic_type(candidates: list[PerceptionCandidate]) -> str | None:
    vlm = [c for c in candidates if c.source == "vlm" and c.semantic_type]
    if vlm:
        return vlm[0].semantic_type
    for c in candidates:
        if c.semantic_type:
            return c.semantic_type
    return "other"


def _merge_confidence(candidates: list[PerceptionCandidate]) -> float:
    ocr_conf = max((c.confidence for c in candidates if c.source == "ocr"), default=0.0)
    vlm_conf = max((c.confidence for c in candidates if c.source == "vlm"), default=0.0)
    if ocr_conf and vlm_conf:
        return min(1.0, ocr_conf * 0.6 + vlm_conf * 0.4)
    return max((c.confidence for c in candidates), default=0.0)


def _filter_cv_candidates(
    cv_list: list[PerceptionCandidate],
    ocr_vlm: list[PerceptionCandidate],
    gray_array,
    img_w: int,
    img_h: int,
) -> list[PerceptionCandidate]:
    kept: list[PerceptionCandidate] = []
    for cv in cv_list:
        if not passes_area_filter(cv.bbox, img_w, img_h):
            continue
        if gray_array is not None and interior_std(gray_array, cv.bbox) < INTERIOR_STD_MAX:
            continue
        if any(compute_iou(cv.bbox, other.bbox) > NMS_IOU_THRESHOLD for other in ocr_vlm):
            continue
        kept.append(cv)
    return kept


def _cluster_nms(candidates: list[PerceptionCandidate]) -> list[list[PerceptionCandidate]]:
    if not candidates:
        return []

    sorted_cands = sorted(candidates, key=lambda c: c.confidence, reverse=True)
    clusters: list[list[PerceptionCandidate]] = []
    used = [False] * len(sorted_cands)

    for i, cand in enumerate(sorted_cands):
        if used[i]:
            continue
        cluster = [cand]
        used[i] = True
        for j in range(i + 1, len(sorted_cands)):
            if used[j]:
                continue
            if compute_iou(cand.bbox, sorted_cands[j].bbox) > NMS_IOU_THRESHOLD:
                cluster.append(sorted_cands[j])
                used[j] = True
        clusters.append(cluster)
    return clusters


def fuse_candidates(
    ocr: list[PerceptionCandidate],
    cv: list[PerceptionCandidate],
    vlm: list[PerceptionCandidate],
    img_w: int,
    img_h: int,
    gray_array=None,
) -> list[FusedElement]:
    """Fuse OCR/CV/VLM candidates into deduplicated elements."""
    ocr_vlm = ocr + vlm
    filtered_cv = _filter_cv_candidates(cv, ocr_vlm, gray_array, img_w, img_h)
    all_cands = ocr_vlm + filtered_cv
    clusters = _cluster_nms(all_cands)

    fused: list[FusedElement] = []
    for cluster in clusters:
        sources = sorted({c.source for c in cluster})
        fused.append(
            FusedElement(
                bbox=_pick_bbox(cluster),
                label=_pick_label(cluster),
                semantic_type=_pick_semantic_type(cluster),
                confidence=_merge_confidence(cluster),
                sources=sources,
            )
        )

    fused.sort(key=lambda e: e.confidence, reverse=True)
    logger.info("[PER] Fusion produced %d elements from %d raw candidates", len(fused), len(all_cands))
    return fused
