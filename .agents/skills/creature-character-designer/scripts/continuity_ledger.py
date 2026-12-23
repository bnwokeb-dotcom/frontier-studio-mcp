#!/usr/bin/env python3
"""Deterministic prop, cast, and wardrobe continuity ledger validator.

Catches continuity defects like:
- "three falcons launched, two destroyed, two returned"
- "mother wearing a watch while caught in the fishing net" (viewer catch on Eterya 6.86M hit)
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


def validate_ledger(data: dict[str, Any]) -> dict[str, Any]:
    errors: list[str] = []
    scenes = data.get("scenes", [])
    forbidden_by_char: dict[str, set[str]] = {
        k: {v.lower() for v in vals}
        for k, vals in data.get("forbidden_modern_or_anachronistic", {}).items()
    }
    # Global anachronism defaults for creature/mythic casts unless overridden
    global_forbidden = {v.lower() for v in data.get("global_forbidden_items", [])}

    prev_prop_out: dict[str, int] = {}
    for idx, sc in enumerate(scenes):
        sid = sc.get("scene_id", f"scene_{idx+1}")
        props = sc.get("props", {})
        for pname, pstate in props.items():
            p_in = int(pstate.get("in", 0))
            p_gain = int(pstate.get("gained", 0))
            p_lost = int(pstate.get("lost", 0))
            p_dest = int(pstate.get("destroyed", 0))
            p_out = int(pstate.get("out", 0))
            expected = p_in + p_gain - p_lost - p_dest
            if expected != p_out:
                errors.append(
                    f"[{sid}] Prop math mismatch for '{pname}': {p_in}+{p_gain}-{p_lost}-{p_dest}={expected} != out({p_out})"
                )
            if p_out < 0:
                errors.append(f"[{sid}] Negative count for prop '{pname}': out={p_out}")
            if pname in prev_prop_out and p_in != prev_prop_out[pname]:
                errors.append(
                    f"[{sid}] Prop carry-over break for '{pname}': previous out={prev_prop_out[pname]} != current in={p_in}"
                )
            prev_prop_out[pname] = p_out

        # Wardrobe / anachronism check (catches "watch in the net" errors)
        wardrobe = sc.get("wardrobe", {})
        for char_id, items in wardrobe.items():
            bad_set = global_forbidden | forbidden_by_char.get(char_id, set())
            for item in items:
                if item.lower() in bad_set:
                    errors.append(
                        f"[{sid}] Wardrobe/continuity violation on '{char_id}': forbidden item '{item}'"
                    )

        # Max foreground hero subject check (AI morph defense)
        hero_count = int(sc.get("max_foreground_subjects", len(sc.get("cast", []))))
        if hero_count > 3:
            errors.append(
                f"[{sid}] Too many foreground subjects ({hero_count}) — cap close action beats at 1-2 (max 3 wide) to prevent AI limb morphing"
            )

    return {
        "scenes_checked": len(scenes),
        "error_count": len(errors),
        "passed": len(errors) == 0,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate film prop/cast/wardrobe continuity ledger JSON.")
    parser.add_argument("ledger_json", help="Path to continuity ledger JSON file.")
    args = parser.parse_args()
    data = json.loads(Path(args.ledger_json).read_text(encoding="utf-8-sig"))
    result = validate_ledger(data)
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
