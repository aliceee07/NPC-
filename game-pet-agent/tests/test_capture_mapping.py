"""Unit tests for analysis ↔ screen coordinate mapping."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from pipeline.types import (
    CaptureMeta,
    analysis_center_to_screen,
    analysis_point_to_screen,
)
from services.capture import CaptureService


def _meta(
    grab_w: int = 1920,
    grab_h: int = 1080,
    analysis_w: int = 1280,
    analysis_h: int = 720,
    grab_left: int = 0,
    grab_top: int = 0,
) -> CaptureMeta:
    return CaptureMeta(
        screen_w=1920,
        screen_h=1080,
        grab_left=grab_left,
        grab_top=grab_top,
        grab_w=grab_w,
        grab_h=grab_h,
        analysis_w=analysis_w,
        analysis_h=analysis_h,
        scale_x=analysis_w / grab_w,
        scale_y=analysis_h / grab_h,
        dpi_scale=1.0,
    )


def test_analysis_point_to_screen_origin() -> None:
    meta = _meta()
    assert analysis_point_to_screen(0, 0, meta) == (0, 0)


def test_analysis_point_to_screen_scaled() -> None:
    meta = _meta(grab_w=1920, grab_h=1080, analysis_w=1280, analysis_h=720)
    sx, sy = analysis_point_to_screen(640, 360, meta)
    assert sx == 960
    assert sy == 540


def test_analysis_center_to_screen_bbox() -> None:
    meta = _meta(grab_w=1000, grab_h=500, analysis_w=500, analysis_h=250)
    bbox = (100, 50, 200, 100)
    sx, sy = analysis_center_to_screen(bbox, meta)
    assert sx == 400
    assert sy == 200


def test_grab_offset_applied() -> None:
    meta = _meta(
        grab_w=800,
        grab_h=600,
        analysis_w=800,
        analysis_h=600,
        grab_left=100,
        grab_top=50,
    )
    assert analysis_point_to_screen(400, 300, meta) == (500, 350)


def test_capture_service_meta_scales() -> None:
    fake = Image.new("RGB", (2000, 1000), color=(0, 128, 255))
    svc = CaptureService(max_long_edge=1000, grab_fn=lambda: fake)
    result = svc.capture()
    meta = result.meta
    assert meta.grab_w == 2000
    assert meta.grab_h == 1000
    assert max(meta.analysis_w, meta.analysis_h) == 1000
    assert meta.scale_x == pytest.approx(meta.analysis_w / 2000)
    assert meta.scale_y == pytest.approx(meta.analysis_h / 1000)
    cx, cy = analysis_center_to_screen((0, 0, meta.analysis_w, meta.analysis_h), meta)
    assert cx == 1000
    assert cy == 500
