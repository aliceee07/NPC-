"""Full-screen capture with analysis scaling and CaptureMeta coordinate mapping."""

from __future__ import annotations

import ctypes
import io
import logging
from typing import Callable

from PIL import Image, ImageGrab

from pipeline.types import (
    DEFAULT_MAX_SCREENSHOT_LONG_EDGE,
    CaptureMeta,
    CaptureResult,
)

logger = logging.getLogger(__name__)


def _get_windows_dpi_scale() -> float:
    try:
        user32 = ctypes.windll.user32
        hdc = user32.GetDC(0)
        dpi = ctypes.windll.gdi32.GetDeviceCaps(hdc, 88)
        user32.ReleaseDC(0, hdc)
        return max(1.0, dpi / 96.0)
    except Exception:
        return 1.0


def _get_screen_size() -> tuple[int, int]:
    try:
        user32 = ctypes.windll.user32
        return int(user32.GetSystemMetrics(0)), int(user32.GetSystemMetrics(1))
    except Exception:
        return (1920, 1080)


class CaptureService:
    """Grab screen, optionally downscale for analysis, emit CaptureMeta + JPEG."""

    def __init__(
        self,
        max_long_edge: int = DEFAULT_MAX_SCREENSHOT_LONG_EDGE,
        jpeg_quality: int = 75,
        grab_fn: Callable[[], Image.Image] | None = None,
    ) -> None:
        self.max_long_edge = max_long_edge
        self.jpeg_quality = jpeg_quality
        self._grab_fn = grab_fn or ImageGrab.grab

    def capture(self, bbox: tuple[int, int, int, int] | None = None) -> CaptureResult:
        """
        Capture screen (or region), scale to analysis image, build CaptureMeta.

        bbox: optional (left, top, right, bottom) for partial grab; default full screen.
        """
        if bbox is not None:
            image = self._grab_fn(bbox)
            grab_left, grab_top = bbox[0], bbox[1]
            grab_w = bbox[2] - bbox[0]
            grab_h = bbox[3] - bbox[1]
        else:
            image = self._grab_fn()
            grab_left, grab_top = 0, 0
            grab_w, grab_h = image.size

        screen_w, screen_h = _get_screen_size()
        dpi_scale = _get_windows_dpi_scale()

        analysis = image
        aw, ah = grab_w, grab_h
        long_edge = max(grab_w, grab_h)
        if long_edge > self.max_long_edge:
            ratio = self.max_long_edge / long_edge
            aw = int(grab_w * ratio)
            ah = int(grab_h * ratio)
            analysis = image.resize((aw, ah), resample=Image.Resampling.LANCZOS)

        scale_x = aw / grab_w if grab_w else 1.0
        scale_y = ah / grab_h if grab_h else 1.0

        meta = CaptureMeta(
            screen_w=screen_w,
            screen_h=screen_h,
            grab_left=grab_left,
            grab_top=grab_top,
            grab_w=grab_w,
            grab_h=grab_h,
            analysis_w=aw,
            analysis_h=ah,
            scale_x=scale_x,
            scale_y=scale_y,
            dpi_scale=dpi_scale,
        )

        buffer = io.BytesIO()
        analysis.save(buffer, format="JPEG", quality=self.jpeg_quality, optimize=True)
        jpeg_bytes = buffer.getvalue()

        logger.info(
            "[CAP] grab=%sx%s analysis=%sx%s scale=(%.4f,%.4f) dpi=%.2f",
            grab_w,
            grab_h,
            aw,
            ah,
            scale_x,
            scale_y,
            dpi_scale,
        )

        return CaptureResult(
            meta=meta,
            jpeg_bytes=jpeg_bytes,
            analysis_image=analysis,
        )
