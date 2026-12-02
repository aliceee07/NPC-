#!/usr/bin/env python3
"""Phase A grounding benchmark — perception rounds + optional click/verify metrics."""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SRC_ROOT = PROJECT_ROOT / "src"
if str(SRC_ROOT) not in sys.path:
    sys.path.insert(0, str(SRC_ROOT))

from pipeline.grounding_loop import (  # noqa: E402
    GroundingLoop,
    GroundingLoopCallbacks,
    GroundingLoopConfig,
)
from services.capture import CaptureService  # noqa: E402


@dataclass
class BenchmarkStats:
    rounds: int = 0
    perception_ok: int = 0
    elements_total: int = 0
    clicks_attempted: int = 0
    clicks_ok: int = 0
    verify_success: int = 0
    verify_weak_success: int = 0
    verify_failed: int = 0
    budget_blocked: int = 0
    errors: list[str] = field(default_factory=list)
    round_dirs: list[str] = field(default_factory=list)

    def record_round(self, result) -> None:
        self.rounds += 1
        if result.round_dir:
            self.round_dirs.append(result.round_dir)
        if result.error:
            self.errors.append(result.error)
            return
        self.perception_ok += 1
        self.elements_total += len(result.perception.elements)
        if result.selected_stable_id:
            self.clicks_attempted += 1
        if any(r.status == "ok" for r in result.execute_results):
            self.clicks_ok += 1
        if result.transition:
            status = result.transition.status
            if status == "success":
                self.verify_success += 1
            elif status == "weak_success":
                self.verify_weak_success += 1
            else:
                self.verify_failed += 1
        if result.budget_blocked:
            self.budget_blocked += 1

    def to_dict(self) -> dict:
        avg_elements = (
            self.elements_total / self.perception_ok if self.perception_ok else 0.0
        )
        return {
            "rounds": self.rounds,
            "perception_ok": self.perception_ok,
            "avg_elements": round(avg_elements, 2),
            "clicks_attempted": self.clicks_attempted,
            "clicks_ok": self.clicks_ok,
            "verify_success": self.verify_success,
            "verify_weak_success": self.verify_weak_success,
            "verify_failed": self.verify_failed,
            "budget_blocked": self.budget_blocked,
            "errors": self.errors,
            "round_dirs": self.round_dirs,
        }


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run Phase A grounding benchmark.")
    parser.add_argument("--rounds", type=int, default=5, help="Number of rounds (default 5)")
    parser.add_argument("--interval", type=float, default=2.0, help="Seconds between rounds")
    parser.add_argument("--api-key", default="", help="SiliconFlow API key (VLM)")
    parser.add_argument("--model", default="deepseek-ai/deepseek-vl2", help="VLM model")
    parser.add_argument("--skip-vlm", action="store_true", help="OCR+CV only, skip VLM")
    parser.add_argument(
        "--mode",
        choices=("none", "auto", "human"),
        default="none",
        help="Click selection: none=perception only, auto=first button, human=stdin",
    )
    parser.add_argument("--stable-id", default="", help="Auto mode: fixed stable_id to click")
    parser.add_argument(
        "--output",
        type=Path,
        default=PROJECT_ROOT / "logs" / "grounding" / "benchmark_report.json",
        help="JSON report path",
    )
    return parser.parse_args()


def _human_select(perception_result) -> str | None:
    print("\n--- Elements (display_id → stable_id) ---")
    for elem in perception_result.elements[:20]:
        label = elem.label or "(no label)"
        print(
            f"  [{elem.display_id}] {elem.stable_id} type={elem.semantic_type} label={label!r}"
        )
    if not perception_result.elements:
        print("  (no elements)")
        return None
    raw = input("Enter display_id or stable_id to click (empty=skip): ").strip()
    if not raw:
        return None
    for elem in perception_result.elements:
        if raw in (elem.display_id, elem.stable_id):
            return elem.stable_id
    return raw


def main() -> int:
    args = _parse_args()
    stats = BenchmarkStats()

    config = GroundingLoopConfig(
        api_key=args.api_key,
        model=args.model,
        skip_vlm=args.skip_vlm,
        selection_mode=args.mode,
        auto_stable_id=args.stable_id,
        interval_sec=args.interval,
        max_rounds=args.rounds,
        require_focus=False,
    )

    callbacks = GroundingLoopCallbacks(
        on_log=lambda lvl, msg: print(f"[{lvl}] {msg}"),
        select_click_target=_human_select if args.mode == "human" else None,
    )

    loop = GroundingLoop(config=config, callbacks=callbacks)
    skip_click = args.mode == "none"

    print(f"Benchmark: {args.rounds} rounds, mode={args.mode}, skip_vlm={args.skip_vlm}")
    started = time.time()

    for i in range(1, args.rounds + 1):
        print(f"\n=== Round {i}/{args.rounds} ===")
        try:
            result = loop.run_single_round(round_number=i, skip_click=skip_click)
            stats.record_round(result)
            print(
                f"  elements={len(result.perception.elements)} "
                f"click={result.selected_stable_id or '-'} "
                f"verify={result.transition.status if result.transition else '-'}"
            )
        except Exception as err:
            stats.errors.append(str(err))
            print(f"  ERROR: {err}")
        if i < args.rounds:
            time.sleep(max(0.5, args.interval))

    elapsed = time.time() - started
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "elapsed_sec": round(elapsed, 2),
        "config": {
            "rounds": args.rounds,
            "mode": args.mode,
            "skip_vlm": args.skip_vlm,
        },
        "stats": stats.to_dict(),
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nReport: {args.output}")
    print(json.dumps(stats.to_dict(), ensure_ascii=False, indent=2))

    return 0 if not stats.errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
