"""OCR provider — RapidOCR with graceful fallback when not installed."""

from __future__ import annotations

import io
import logging

import numpy as np
from PIL import Image

from pipeline.types import PerceptionCandidate

logger = logging.getLogger(__name__)

_RAPID_OCR = None
_RAPID_OCR_TRIED = False


def _get_rapid_ocr():
    global _RAPID_OCR, _RAPID_OCR_TRIED
    if _RAPID_OCR_TRIED:
        return _RAPID_OCR
    _RAPID_OCR_TRIED = True
    try:
        from rapidocr_onnxruntime import RapidOCR

        _RAPID_OCR = RapidOCR()
        logger.info("[PER] RapidOCR initialized")
    except ImportError:
        logger.warning(
            "[PER] rapidocr-onnxruntime not installed — OCR returns empty list"
        )
        _RAPID_OCR = None
    except Exception as err:
        logger.warning("[PER] RapidOCR init failed: %s", err)
        _RAPID_OCR = None
    return _RAPID_OCR


def _pil_to_bgr(image: Image.Image) -> np.ndarray:
    rgb = np.array(image.convert("RGB"))
    return rgb[:, :, ::-1].copy()


def _infer_semantic_type(text: str) -> str:
    lowered = text.lower()
    if any(k in lowered for k in ("确定", "取消", "开始", "确认", "ok", "start", "button")):
        return "button"
    if len(text) <= 2 and text.isdigit():
        return "icon"
    return "text"


def run_ocr(image: Image.Image) -> list[PerceptionCandidate]:
    """Run OCR on analysis image and return unified candidates."""
    engine = _get_rapid_ocr()
    if engine is None:
        return []

    try:
        result, _ = engine(_pil_to_bgr(image))
    except Exception as err:
        logger.warning("[PER] OCR inference failed: %s", err)
        return []

    if not result:
        return []

    candidates: list[PerceptionCandidate] = []
    for item in result:
        try:
            box, text, score = item[0], item[1], float(item[2])
        except (IndexError, TypeError, ValueError):
            continue

        label = str(text).strip() if text is not None else ""
        if not label:
            continue

        xs = [int(p[0]) for p in box]
        ys = [int(p[1]) for p in box]
        x, y = min(xs), min(ys)
        w, h = max(xs) - x, max(ys) - y
        if w <= 0 or h <= 0:
            continue

        candidates.append(
            PerceptionCandidate(
                source="ocr",
                bbox=(x, y, w, h),
                label=label,
                semantic_type=_infer_semantic_type(label),
                confidence=max(0.0, min(1.0, score)),
                meta={"ocr_engine": "rapidocr"},
            )
        )

    logger.info("[PER] OCR produced %d candidates", len(candidates))
    return candidates


def jpeg_bytes_to_image(jpeg_bytes: bytes) -> Image.Image:
    return Image.open(io.BytesIO(jpeg_bytes)).convert("RGB")
