#!/usr/bin/env python3
"""
bond_ledger.py — validates a bond ledger so the emotional core cannot drift.

Implements the bond-ledger law. A bond that is not recorded drifts, and a
drifted bond is why audiences stop caring at minute 9.

Usage:
    python bond_ledger.py <bond.json>

Exit code 0 = pass, 1 = violations found.
"""
import json
import sys
from pathlib import Path

AFFECTION_PATTERNS = [
    "i love you", "i care about you", "you mean everything",
    "i need you", "my heart", "i feel for you",
    "you're important to me", "i'm here for you",
]


def validate(bond):
    v = []

    def bad(code, msg):
        v.append({"code": code, "message": msg})

    beats = bond.get("beats", [])
    if not beats:
        bad("E001", "bond has no beats; a bond with no recorded beats cannot be tracked")
        return v

    parties = bond.get("parties", [])
    if len(parties) != 2:
        bad("E002", f"bond must name exactly 2 parties, found {len(parties)}")

    asym = bond.get("asymmetry", {})
    if not asym.get("she_knows") and not asym.get("he_knows"):
        bad("E003", "asymmetry empty: if both parties know the same things the mystery engine is dead")

    # debt must fall monotonically until the midpoint crossing, then may rise once
    debts = [(b.get("t_sort", i), b.get("debt_after", 0)) for i, b in enumerate(beats)]
    debts.sort()
    values = [d for _, d in debts]
    crossings = 0
    crossed_at = None
    for i in range(1, len(values)):
        prev, cur = values[i - 1], values[i]
        if prev < 0 <= cur:
            crossings += 1
            crossed_at = i
    if crossings != 1:
        bad("E005", f"debt crossed zero {crossings} time(s); must cross exactly once at the midpoint")
    limit = crossed_at if crossed_at is not None else len(values)
    for i in range(1, limit):
        if values[i] > values[i - 1]:
            bad("E004", f"debt increased ({values[i-1]} -> {values[i]}) before the midpoint; "
                        "sacrifice must accumulate, never be repaid early")

    # cost beats before first care labour
    cost_t = [b.get("t", "") for b in beats if b.get("type") == "cost"]
    care_t = [b.get("t", "") for b in beats if b.get("type") == "care_labour"]
    if len(cost_t) < 2:
        bad("E006", f"only {len(cost_t)} cost beat(s); need >=2 before tenderness reads as sacrifice not petting")
    if care_t and cost_t and min(care_t) < min(cost_t):
        bad("E007", "care labour occurs before any cost beat; order is reversed and will read as a pet")

    # at least one unseen sacrifice
    if not any(b.get("visible_to_other") is False for b in beats):
        bad("E008", "no unseen sacrifice beat; this is where audience love is manufactured")

    # irreversible trust at midpoint
    if not any(b.get("type") == "irreversible_trust" for b in beats):
        bad("E009", "no irreversible_trust beat; the bond never becomes unbreakable")

    # forbidden declarations of affection in dialogue
    for line in bond.get("dialogue_lines", []):
        low = line.lower()
        for p in AFFECTION_PATTERNS:
            if p in low:
                bad("E010", f"declaration of affection in dialogue: {line!r}")

    # social prohibition must be stated
    if not bond.get("socially_forbidden"):
        bad("E011", "socially_forbidden not set; without it the bond carries no tension")

    return v


def main():
    if len(sys.argv) < 2:
        print("usage: python bond_ledger.py <bond.json>", file=sys.stderr)
        return 2
    bond = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    violations = validate(bond)
    print(json.dumps({
        "bond_id": bond.get("bond_id", "unknown"),
        "passed": not violations,
        "violation_count": len(violations),
        "violations": violations,
    }, indent=2))
    return 0 if not violations else 1


if __name__ == "__main__":
    sys.exit(main())
