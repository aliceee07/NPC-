"""Set-of-Mark (SOM) renderer — numbered bounding boxes on screenshot."""

from __future__ import annotations

import io
import logging

from PIL import Image, ImageDraw, ImageFont

from pipeline.types import ScreenElement

logger = logging.getLogger(__name__)

_COLORS = [
    "#e74c3c",
    "#3498db",
    "#2ecc71",
    "#f39c12",
    "#9b59b6",
    "#1abc9c",
    "#e67e22",
    "#34495e",
]


def _load_font(size: int = 14) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("arial.ttf", "Arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def render_som(
    image: Image.Image,
    elements: list[ScreenElement],
    *,
    line_width: int = 2,
) -> tuple[Image.Image, bytes]:
    """Draw numbered boxes; assigns display_id on each element in-place."""
    marked = image.copy().convert("RGB")
    draw = ImageDraw.Draw(marked)
    font = _load_font()

    for idx, elem in enumerate(elements, start=1):
        display_id = str(idx)
        elem.display_id = display_id

        x, y, w, h = elem.bbox
        color = _COLORS[(idx - 1) % len(_COLORS)]
        x2, y2 = x + w, y + h
        draw.rectangle([x, y, x2, y2], outline=color, width=line_width)

        tag = f"[{display_id}]"
        tag_w = 8 + len(tag) * 7
        draw.rectangle([x, max(0, y - 18), x + tag_w, y], fill=color)
        draw.text((x + 4, max(0, y - 16)), tag, fill="white", font=font)

    buf = io.BytesIO()
    marked.save(buf, format="JPEG", quality=85, optimize=True)
    logger.info("[PER] SOM rendered with %d marks", len(elements))
    return marked, buf.getvalue()
