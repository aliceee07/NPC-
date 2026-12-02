"""Tests for perception fusion (NMS IoU 0.5, bbox from OCR)."""

from __future__ import annotations

import numpy as np

from pipeline.types import NMS_IOU_THRESHOLD, PerceptionCandidate
from services.perception_fusion import compute_iou, fuse_candidates


def test_iou_identical_boxes():
    box = (10, 10, 100, 50)
    assert compute_iou(box, box) == 1.0


def test_iou_no_overlap():
    assert compute_iou((0, 0, 10, 10), (50, 50, 10, 10)) == 0.0


def test_nms_merges_ocr_and_vlm():
    ocr = [
        PerceptionCandidate(
            source="ocr",
            bbox=(100, 100, 80, 30),
            label="开始",
            semantic_type="text",
            confidence=0.9,
        )
    ]
    vlm = [
        PerceptionCandidate(
            source="vlm",
            bbox=(105, 98, 85, 35),
            label="开始游戏按钮",
            semantic_type="button",
            confidence=0.85,
        )
    ]
    fused = fuse_candidates(ocr, [], vlm, 1280, 720)
    assert len(fused) == 1
    elem = fused[0]
    assert elem.bbox == (100, 100, 80, 30)
    assert elem.label == "开始游戏按钮"
    assert elem.semantic_type == "button"
    assert "ocr" in elem.sources and "vlm" in elem.sources


def test_cv_dropped_when_covered_by_ocr():
    ocr = [
        PerceptionCandidate(
            source="ocr",
            bbox=(200, 200, 60, 24),
            label="确定",
            semantic_type="button",
            confidence=0.88,
        )
    ]
    cv = [
        PerceptionCandidate(
            source="cv",
            bbox=(198, 198, 64, 28),
            semantic_type="other",
            confidence=0.5,
            meta={"interior_std": 30},
        )
    ]
    gray = np.full((720, 1280), 128.0, dtype=np.float32)
    fused = fuse_candidates(ocr, cv, [], 1280, 720, gray_array=gray)
    assert len(fused) == 1
    assert fused[0].sources == ["ocr"]


def test_cv_kept_when_not_covered():
    cv = [
        PerceptionCandidate(
            source="cv",
            bbox=(400, 300, 48, 48),
            semantic_type="other",
            confidence=0.55,
            meta={"interior_std": 25},
        )
    ]
    gray = np.full((720, 1280), 100.0, dtype=np.float32)
    patch = gray[300:348, 400:448]
    patch[:, ::2] = 180.0
    patch[:, 1::2] = 120.0
    fused = fuse_candidates([], cv, [], 1280, 720, gray_array=gray)
    assert len(fused) == 1
    assert fused[0].sources == ["cv"]


def test_iou_threshold_constant():
    assert NMS_IOU_THRESHOLD == 0.5
