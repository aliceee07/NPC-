"""Perception module — OCR + CV + VLM → Candidate → fuse → track → SOM."""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from PIL import Image

from pipeline.types import CaptureMeta, CaptureResult, PerceptionCandidate, ScreenElement
from services.cv_heuristic import detect_cv_candidates
from services.element_tracker import assign_stable_ids
from services.llm_client import DEFAULT_MODEL, SiliconFlowClient
from services.ocr_provider import jpeg_bytes_to_image, run_ocr
from services.perception_format import format_elements_top20
from services.perception_fusion import fuse_candidates
from services.som_renderer import render_som

logger = logging.getLogger(__name__)

PROMPT_PATH = os.path.join(os.path.dirname(__file__), "..", "prompts", "perception_som.md")


@dataclass
class PerceptionResult:
    """Full Perception round output."""

    elements: list[ScreenElement]
    top20_text: str
    marked_jpeg: bytes
    candidates_raw: dict[str, list[dict[str, Any]]]
    round_number: int
    scene_summary: str = ""
    match_log: dict[str, str] = field(default_factory=dict)


@dataclass
class VlmConfig:
    api_key: str = ""
    model: str = DEFAULT_MODEL
    enabled: bool = True


def _load_vlm_prompt() -> str:
    try:
        with open(PROMPT_PATH, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        logger.warning("[PER] perception_som.md not found, using inline prompt")
        return "Identify UI elements; return JSON with scene_summary and elements."


def _parse_bbox(raw: Any, img_w: int, img_h: int) -> tuple[int, int, int, int] | None:
    if not isinstance(raw, (list, tuple)) or len(raw) < 4:
        return None
    try:
        x, y, w, h = int(raw[0]), int(raw[1]), int(raw[2]), int(raw[3])
    except (TypeError, ValueError):
        return None
    if w <= 0 or h <= 0:
        return None
    x = max(0, min(x, img_w - 1))
    y = max(0, min(y, img_h - 1))
    w = min(w, img_w - x)
    h = min(h, img_h - y)
    if w <= 0 or h <= 0:
        return None
    return (x, y, w, h)


def _parse_vlm_json(raw_text: str, img_w: int, img_h: int) -> tuple[str, list[PerceptionCandidate]]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = text.strip("`").replace("json", "", 1).strip()

    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        left, right = text.find("{"), text.rfind("}")
        if left < 0 or right <= left:
            logger.warning("[PER] VLM output not valid JSON")
            return "", []
        obj = json.loads(text[left : right + 1])

    scene_summary = str(obj.get("scene_summary", "") or "").strip()
    elements_raw = obj.get("elements", [])
    if not isinstance(elements_raw, list):
        return scene_summary, []

    candidates: list[PerceptionCandidate] = []
    for item in elements_raw[:30]:
        if not isinstance(item, dict):
            continue
        bbox = _parse_bbox(item.get("bbox"), img_w, img_h)
        if bbox is None:
            continue
        label_raw = item.get("label")
        label = str(label_raw).strip() if label_raw is not None else None
        stype = str(item.get("semantic_type") or "other").lower().strip()
        if stype not in ("button", "input", "icon", "text", "other"):
            stype = "other"
        try:
            conf = float(item.get("confidence", 0.7))
        except (TypeError, ValueError):
            conf = 0.7

        candidates.append(
            PerceptionCandidate(
                source="vlm",
                bbox=bbox,
                label=label,
                semantic_type=stype,
                confidence=max(0.0, min(1.0, conf)),
                meta={"vlm": True},
            )
        )

    return scene_summary, candidates


class PerceptionModule:
    """Full Perception pipeline: OCR + CV + VLM → fuse → track → SOM (v1: no cache)."""

    def __init__(
        self,
        vlm_config: VlmConfig | None = None,
        llm_client: SiliconFlowClient | None = None,
    ) -> None:
        self.vlm_config = vlm_config or VlmConfig()
        self._llm_client = llm_client
        self._tracked: list = []
        self._vlm_prompt = _load_vlm_prompt()

    def reset_tracking(self) -> None:
        self._tracked.clear()

    def _get_llm_client(self) -> SiliconFlowClient | None:
        if self._llm_client is not None:
            return self._llm_client
        if not self.vlm_config.api_key:
            return None
        return SiliconFlowClient(
            api_key=self.vlm_config.api_key,
            model=self.vlm_config.model,
            max_tokens=2048,
            temperature=0.1,
        )

    def run_vlm_adapter(
        self,
        image: Image.Image,
        meta: CaptureMeta,
    ) -> tuple[str, list[PerceptionCandidate]]:
        """VLM adapter → unified PerceptionCandidate list."""
        img_w, img_h = image.size
        cfg = self.vlm_config

        if not cfg.enabled:
            logger.info("[PER] VLM disabled — skipping")
            return "", []

        client = self._get_llm_client()
        if client is None:
            logger.warning("[PER] VLM api_key missing — skipping VLM adapter")
            return "", []

        import base64
        import io

        buf = io.BytesIO()
        image.save(buf, format="JPEG", quality=75)
        b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
        messages = [
            {"role": "system", "content": self._vlm_prompt},
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "low"},
                    },
                    {
                        "type": "text",
                        "text": f"Screenshot size: {img_w}x{img_h} pixels. Return JSON only.",
                    },
                ],
            },
        ]

        try:
            result = client.chat_completion(messages)
            scene_summary, candidates = _parse_vlm_json(result.content, img_w, img_h)
        except Exception as err:
            logger.warning("[PER] VLM adapter failed: %s", err)
            return "", []

        logger.info("[PER] VLM produced %d candidates", len(candidates))
        return scene_summary, candidates

    def run(
        self,
        capture: CaptureResult,
        *,
        round_number: int = 0,
        skip_vlm: bool = False,
    ) -> PerceptionResult:
        """Run full Perception round — v1 always full OCR+CV+VLM, no screen_hash cache."""
        meta = capture.meta
        image = jpeg_bytes_to_image(capture.jpeg_bytes)
        img_w, img_h = meta.analysis_w, meta.analysis_h

        logger.info("[PER] Round %d — full perception (OCR+CV+VLM)", round_number)

        ocr_candidates = run_ocr(image)
        cv_candidates = detect_cv_candidates(image)

        scene_summary = ""
        vlm_candidates: list[PerceptionCandidate] = []
        if not skip_vlm:
            scene_summary, vlm_candidates = self.run_vlm_adapter(image, meta)

        gray = np.array(image.convert("L"), dtype=np.float32)
        fused = fuse_candidates(
            ocr_candidates,
            cv_candidates,
            vlm_candidates,
            img_w,
            img_h,
            gray_array=gray,
        )

        elements, self._tracked, match_log = assign_stable_ids(
            fused,
            self._tracked,
            round_number,
        )

        _, marked_jpeg = render_som(image, elements)
        top20_text = format_elements_top20(elements)

        candidates_raw = {
            "ocr": [c.to_dict() for c in ocr_candidates],
            "cv": [c.to_dict() for c in cv_candidates],
            "vlm": [c.to_dict() for c in vlm_candidates],
        }

        logger.info(
            "[PER] Round %d complete: %d elements (ocr=%d cv=%d vlm=%d)",
            round_number,
            len(elements),
            len(ocr_candidates),
            len(cv_candidates),
            len(vlm_candidates),
        )

        return PerceptionResult(
            elements=elements,
            top20_text=top20_text,
            marked_jpeg=marked_jpeg,
            candidates_raw=candidates_raw,
            round_number=round_number,
            scene_summary=scene_summary,
            match_log=match_log,
        )

    def elements_as_json(self, result: PerceptionResult) -> list[dict[str, Any]]:
        return [e.to_dict() for e in result.elements]
