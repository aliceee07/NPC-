"""Lightweight Phase A grounding logs under logs/grounding/round_NNN/."""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pipeline.types import CaptureMeta, CaptureResult

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_GROUNDING_DIR = PROJECT_ROOT / "logs" / "grounding"


class GroundingTrace:
    """Write per-round artifacts for CAP/PER/EXE/VER/BUDGET debugging."""

    def __init__(self, base_dir: Path | str | None = None) -> None:
        self.base_dir = Path(base_dir) if base_dir else DEFAULT_GROUNDING_DIR
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self._round_index = self._next_round_index()

    def _next_round_index(self) -> int:
        max_n = 0
        if not self.base_dir.exists():
            return 1
        for p in self.base_dir.iterdir():
            if p.is_dir() and p.name.startswith("round_"):
                try:
                    max_n = max(max_n, int(p.name.split("_", 1)[1]))
                except ValueError:
                    continue
        return max_n + 1

    @property
    def round_dir(self) -> Path:
        return self.base_dir / f"round_{self._round_index:03d}"

    def start_round(self) -> Path:
        self.round_dir.mkdir(parents=True, exist_ok=True)
        logger.info("[CAP] grounding round dir: %s", self.round_dir)
        return self.round_dir

    def write_json(self, filename: str, data: Any) -> Path:
        path = self.round_dir / filename
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return path

    def write_capture(
        self,
        capture: CaptureResult,
        *,
        save_analysis_jpg: bool = True,
    ) -> None:
        self.start_round()
        self.write_json("capture_meta.json", capture.meta.to_dict())
        if save_analysis_jpg:
            jpg_path = self.round_dir / "analysis.jpg"
            jpg_path.write_bytes(capture.jpeg_bytes)
        session_line = (
            f"[{datetime.now(timezone.utc).isoformat()}] [CAP] "
            f"round={self._round_index:03d} analysis={capture.meta.analysis_w}x"
            f"{capture.meta.analysis_h}\n"
        )
        session_log = self.base_dir.parent / f"session_grounding_{datetime.now().strftime('%Y%m%d')}.log"
        with open(session_log, "a", encoding="utf-8") as f:
            f.write(session_line)

    def write_capture_meta(self, meta: CaptureMeta) -> None:
        self.start_round()
        self.write_json("capture_meta.json", meta.to_dict())

    def append_module_log(self, tag: str, message: str, extra: dict | None = None) -> None:
        """Append one line to round-local trace (PER/EXE/VER/BUDGET)."""
        self.start_round()
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "tag": tag,
            "message": message,
            "extra": extra or {},
        }
        trace_path = self.round_dir / "trace.jsonl"
        with open(trace_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def next_round(self) -> int:
        """Advance to a new round directory for the next capture cycle."""
        self._round_index += 1
        return self._round_index
