#!/usr/bin/env python3
"""
retention_scorer.py — deterministic pre-spend beat-sheet grader.

Grades a beat sheet BEFORE any render money is spent. Implements the
retention mechanics as pass/fail checks plus a 0-100 score.

Usage:
    python retention_scorer.py <beats.json> [--min-score 70]

Input schema (beats.json):
{
  "film_id": "iron_vigil",
  "runtime_s": 1330,
  "beats": [
    {"t": 6,   "type": "wrongness", "note": "ice not melting in boiling pot"},
    {"t": 42,  "type": "cost",      "note": "burns own hand on seal"},
    {"t": 103, "type": "reveal",    "note": "creature face-to-face"},
    {"t": 180, "type": "loop_open", "id": "L1", "note": "whose handprint"},
    {"t": 300, "type": "loop_close","id": "L1"},
    {"t": 120, "type": "plant",     "id": "P1", "note": "handprint too high"},
    {"t": 870, "type": "payoff",    "id": "P1", "note": "creature is 11ft"},
    {"t": 1290,"type": "unpaid_debt","note": "second seal still warm"}
  ]
}

Exit code 0 = pass, 1 = fail.
"""
import json
import sys
from pathlib import Path

THRESHOLDS = {
    "wrongness_by_s": 15,
    "reveal_by_s": 120,
    "max_loop_gap_s": 90,
    "max_open_loops": 5,
    "min_plants": 3,
    "min_payoffs": 3,
    "max_exposition_block_s": 15,
    "min_score": 70,
}


def grade(data):
    beats = sorted(data.get("beats", []), key=lambda b: b.get("t", 0))
    runtime = data.get("runtime_s", 0)
    checks = []

    def add(cid, ok, detail, weight):
        checks.append({"id": cid, "pass": bool(ok), "detail": detail, "weight": weight})

    by_type = {}
    for b in beats:
        by_type.setdefault(b.get("type", "beat"), []).append(b)

    # C1 — wrongness beat inside the first 15s
    wrong = [b for b in by_type.get("wrongness", []) if b["t"] <= THRESHOLDS["wrongness_by_s"]]
    add("C1_wrongness_beat", len(wrong) >= 1,
        f"found {len(wrong)} wrongness beat(s) at t<={THRESHOLDS['wrongness_by_s']}s; need >=1", 15)

    # C2 — direct reveal before 2:00
    rev = [b for b in by_type.get("reveal", []) if b["t"] <= THRESHOLDS["reveal_by_s"]]
    add("C2_reveal_by_120s", len(rev) >= 1,
        f"found {len(rev)} reveal(s) at t<={THRESHOLDS['reveal_by_s']}s; need >=1", 15)

    # C3 — loop density: never zero, never > max, no gap > 90s
    open_ids = set()
    worst_gap = 0.0
    last_event = 0.0
    zero_windows = 0
    overflow_windows = 0
    for b in beats:
        gap = b["t"] - last_event
        if open_ids and gap > worst_gap:
            worst_gap = gap
        if open_ids and gap > THRESHOLDS["max_loop_gap_s"]:
            zero_windows += 1
        if b.get("type") == "loop_open":
            open_ids.add(b.get("id"))
        elif b.get("type") == "loop_close":
            open_ids.discard(b.get("id"))
        if len(open_ids) > THRESHOLDS["max_open_loops"]:
            overflow_windows += 1
        last_event = b["t"]
    add("C3_loop_gap", worst_gap <= THRESHOLDS["max_loop_gap_s"],
        f"worst open-loop gap {worst_gap:.0f}s; limit {THRESHOLDS['max_loop_gap_s']}s", 15)
    add("C4_loop_overflow", overflow_windows == 0,
        f"{overflow_windows} window(s) exceeded {THRESHOLDS['max_open_loops']} concurrent loops", 5)

    # C5 — rewatch bait: plants and payoffs, each payoff after its plant
    plants = {b.get("id"): b["t"] for b in by_type.get("plant", [])}
    payoffs = {b.get("id"): b["t"] for b in by_type.get("payoff", [])}
    matched = [pid for pid in payoffs if pid in plants and payoffs[pid] > plants[pid]]
    add("C5_plants", len(plants) >= THRESHOLDS["min_plants"],
        f"{len(plants)} plant(s); need >={THRESHOLDS['min_plants']}", 10)
    add("C6_payoffs", len(matched) >= THRESHOLDS["min_payoffs"],
        f"{len(matched)} valid payoff(s) after their plant; need >={THRESHOLDS['min_payoffs']}", 15)

    # C7 — exposition leakage
    expo = [b for b in by_type.get("exposition", []) if b.get("dur", 0) > THRESHOLDS["max_exposition_block_s"]]
    add("C7_exposition", len(expo) == 0,
        f"{len(expo)} exposition block(s) over {THRESHOLDS['max_exposition_block_s']}s", 10)

    # C8 — bond cost beats before first care labour
    costs = [b["t"] for b in by_type.get("cost", [])]
    care = [b["t"] for b in by_type.get("care_labour", [])]
    first_care = min(care) if care else float("inf")
    costs_before = [t for t in costs if t < first_care]
    add("C8_cost_before_care", len(costs_before) >= 2,
        f"{len(costs_before)} cost beat(s) before first care labour; need >=2", 10)

    # C9 — ends on unpaid debt
    add("C9_unpaid_debt", len(by_type.get("unpaid_debt", [])) >= 1,
        f"{len(by_type.get('unpaid_debt', []))} unpaid debt beat(s); need >=1", 5)

    total_w = sum(c["weight"] for c in checks)
    earned = sum(c["weight"] for c in checks if c["pass"])
    score = round(100 * earned / total_w) if total_w else 0

    return {
        "film_id": data.get("film_id", "unknown"),
        "runtime_s": runtime,
        "score": score,
        "passed": score >= THRESHOLDS["min_score"],
        "checks": checks,
        "failed": [c["id"] for c in checks if not c["pass"]],
    }


def main():
    if len(sys.argv) < 2:
        print("usage: python retention_scorer.py <beats.json> [--min-score N]", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    min_score = THRESHOLDS["min_score"]
    if "--min-score" in sys.argv:
        min_score = int(sys.argv[sys.argv.index("--min-score") + 1])

    data = json.loads(path.read_text(encoding="utf-8-sig"))
    result = grade(data)
    result["threshold"] = min_score
    result["passed"] = result["score"] >= min_score
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
