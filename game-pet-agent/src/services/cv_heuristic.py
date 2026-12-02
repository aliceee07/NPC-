"""CV heuristic rectangle detection for UI element candidates."""

from __future__ import annotations

import logging

import numpy as np
from PIL import Image

from pipeline.types import (
    CV_AREA_MAX_RATIO,
    CV_AREA_MIN_RATIO,
    CV_INTERIOR_STD_MAX,
    PerceptionCandidate,
)

logger = logging.getLogger(__name__)

INTERIOR_STD_MAX = CV_INTERIOR_STD_MAX
MIN_AREA_RATIO = CV_AREA_MIN_RATIO
MAX_AREA_RATIO = CV_AREA_MAX_RATIO

_CV2 = None
_CV2_TRIED = False


def _get_cv2():
    global _CV2, _CV2_TRIED
    if _CV2_TRIED:
        return _CV2
    _CV2_TRIED = True
    try:
        import cv2

        _CV2 = cv2
    except ImportError:
        logger.warning("[PER] opencv not installed — CV heuristic uses fallback grid")
        _CV2 = None
    return _CV2


def interior_std(gray: np.ndarray, bbox: tuple[int, int, int, int]) -> float:
    x, y, w, h = bbox
    h_img, w_img = gray.shape[:2]
    x2, y2 = min(x + w, w_img), min(y + h, h_img)
    x, y = max(0, x), max(0, y)
    if x2 <= x or y2 <= y:
        return 0.0
    return float(np.std(gray[y:y2, x:x2]))


def bbox_area_ratio(bbox: tuple[int, int, int, int], img_w: int, img_h: int) -> float:
    _, _, w, h = bbox
    if img_w <= 0 or img_h <= 0:
        return 0.0
    return (w * h) / float(img_w * img_h)


def passes_area_filter(bbox: tuple[int, int, int, int], img_w: int, img_h: int) -> bool:
    ratio = bbox_area_ratio(bbox, img_w, img_h)
    return MIN_AREA_RATIO <= ratio <= MAX_AREA_RATIO


def _find_rectangles_cv2(gray_u8: np.ndarray) -> list[tuple[int, int, int, int]]:
    cv2 = _get_cv2()
    if cv2 is None:
        return []

    blurred = cv2.GaussianBlur(gray_u8, (5, 5), 0)
    edges = cv2.Canny(blurred, 50, 150)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    boxes: list[tuple[int, int, int, int]] = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if w < 8 or h < 8:
            continue
        boxes.append((int(x), int(y), int(w), int(h)))
    return boxes


def _find_rectangles_fallback(gray: np.ndarray) -> list[tuple[int, int, int, int]]:
    h, w = gray.shape[:2]
    boxes: list[tuple[int, int, int, int]] = []
    step = max(32, min(w, h) // 20)
    win = max(48, step * 2)
    for y in range(0, max(1, h - win), step):
        for x in range(0, max(1, w - win), step):
            if float(np.std(gray[y : y + win, x : x + win])) >= INTERIOR_STD_MAX:
                boxes.append((x, y, win, win))
    return boxes


def detect_cv_candidates(image: Image.Image) -> list[PerceptionCandidate]:
    """Detect rectangular UI-like regions via edge/contour heuristics."""
    img_w, img_h = image.size
    gray_f = np.array(image.convert("L"), dtype=np.float32)
    gray_u8 = np.clip(gray_f, 0, 255).astype(np.uint8)

    cv2 = _get_cv2()
    raw_boxes = _find_rectangles_cv2(gray_u8) if cv2 else _find_rectangles_fallback(gray_f)

    candidates: list[PerceptionCandidate] = []
    for bbox in raw_boxes:
        if not passes_area_filter(bbox, img_w, img_h):
            continue
        std_val = interior_std(gray_f, bbox)
        if std_val < INTERIOR_STD_MAX:
            continue

        edge_strength = std_val / 255.0
        candidates.append(
            PerceptionCandidate(
                source="cv",
                bbox=bbox,
                label=None,
                semantic_type="other",
                confidence=min(0.85, 0.35 + edge_strength),
                meta={"cv_edge_strength": round(edge_strength, 4), "interior_std": round(std_val, 2)},
            )
        )

    logger.info("[PER] CV heuristic produced %d candidates", len(candidates))
    return candidates
