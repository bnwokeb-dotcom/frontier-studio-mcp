#!/usr/bin/env python3
"""
title_generator.py — deterministic YouTube title generator + scorer.

A filter rejects bad titles. A generator produces good ones. This does both:
it expands a story package into candidates, then scores each on the mechanics
that actually drive a click at 150px on mobile.

Usage:
    python title_generator.py <story_package.json> [--top 10] [--append-tag] [--min-score 55]

Required package fields:
    protagonist, place_or_force, creature_or_encounter, specific_detail,
    contradiction, number, stake

Optional (each unlocks stronger templates):
    twist, threat, forbidden_rule, sensory_detail, betrayer, deadline, cost,
    runtime_tag
"""
import argparse
import json
import re
import sys
from pathlib import Path

MAX_CHARS = 100
MOBILE_SAFE = 55

PENALTY_WORDS = [
    "shocking", "insane", "you won't believe", "gone wrong", "must see",
    "amazing", "incredible", "unbelievable", "mind blowing",
]

VAGUE_CAST = [
    "2 friends", "two friends", "a group of", "some friends",
    "nothing is as it seems", "creatures from another",
]

# Articles, conjunctions and short prepositions stay lowercase mid-title.
# Pronouns and verbs stay capitalised — lowercasing "it"/"was" reads as a typo.
SMALL_WORDS = {
    "a", "an", "the", "and", "but", "or", "for", "nor", "to", "of", "in",
    "on", "at", "by", "as", "with", "from", "into", "than", "that",
}

# (template, required fields). Templates are attempted in order; any template
# whose fields are missing is skipped rather than producing a broken string.
TEMPLATES = [
    # --- strongest: number + sealed stake + contradiction
    ("{protagonist} Kept {place_or_force} Sealed for {number} Years. {contradiction}",
     ["protagonist", "place_or_force", "number", "contradiction"]),
    # --- strongest: contradiction + number + deadline
    ("{protagonist} Guarded {place_or_force} for {number} Years. Then {specific_detail}",
     ["protagonist", "place_or_force", "number", "specific_detail"]),
    ("{betrayer} Was Bleeding {creature_or_encounter} for {number} Years. {protagonist} Found Out",
     ["betrayer", "creature_or_encounter", "number", "protagonist"]),
    ("{protagonist} Had {deadline} to Stop {threat}",
     ["protagonist", "deadline", "threat"]),
    ("{forbidden_rule}. {protagonist} Went In Anyway",
     ["forbidden_rule", "protagonist"]),
    ("{sensory_detail}. {protagonist} Was the Only One Who Noticed",
     ["sensory_detail", "protagonist"]),
    ("{protagonist} Broke the One Rule Keeping {place_or_force} Sealed",
     ["protagonist", "place_or_force"]),
    ("{protagonist} Was Told to Kill {creature_or_encounter}. He Listened First",
     ["protagonist", "creature_or_encounter"]),
    ("They Sent {protagonist} to Seal It. {creature_or_encounter} Was Already Inside",
     ["protagonist", "creature_or_encounter"]),
    ("{creature_or_encounter} Begged {protagonist} to Save Her. {stake}",
     ["creature_or_encounter", "protagonist", "stake"]),
    ("{protagonist} Found {specific_detail} Inside {place_or_force}",
     ["protagonist", "specific_detail", "place_or_force"]),
    ("Everyone Trusted {protagonist}. {contradiction}",
     ["protagonist", "contradiction"]),
    ("{protagonist} Was Sworn to Protect {place_or_force}. Then {creature_or_encounter} Asked for Help",
     ["protagonist", "place_or_force", "creature_or_encounter"]),
    ("{number} Years of Silence Ended With {specific_detail}",
     ["number", "specific_detail"]),
    ("The Only Thing Keeping {place_or_force} Closed Was {protagonist}",
     ["place_or_force", "protagonist"]),
    ("{protagonist} Discovered What Was Really Feeding {place_or_force}",
     ["protagonist", "place_or_force"]),
    ("{protagonist} Found {creature_or_encounter} Where Nothing Should Have Lived",
     ["protagonist", "creature_or_encounter"]),
    ("He Spent {number} Years Guarding {place_or_force}. {contradiction}",
     ["number", "place_or_force", "contradiction"]),
    ("{contradiction}. {protagonist} Had {deadline}",
     ["contradiction", "protagonist", "deadline"]),
    ("{specific_detail} — and {protagonist} Was the Only One Who Saw It",
     ["specific_detail", "protagonist"]),
    ("{protagonist} Paid {cost} to Break the Seal",
     ["protagonist", "cost"]),
    ("{contradiction} — and Nobody Would Believe {protagonist}",
     ["contradiction", "protagonist"]),
    ("{protagonist} Went Into {place_or_force} and Found {creature_or_encounter}",
     ["protagonist", "place_or_force", "creature_or_encounter"]),
    ("{specific_detail}. {stake}",
     ["specific_detail", "stake"]),
    ("{threat}. {protagonist} Had {deadline}",
     ["threat", "protagonist", "deadline"]),
]


def title_case(text):
    """
    Title-case a title, preserving deliberate capitalisation (proper nouns)
    while keeping articles, conjunctions and short prepositions lowercase.

    Clause separators are preserved exactly as written: a period stays a
    period, an em dash stays an em dash.
    """
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return text

    tokens = re.split(r"(\.\s+|\s+—\s+)", text)
    out = []
    for tok in tokens:
        if not tok:
            continue
        if re.fullmatch(r"\.\s+|\s+—\s+", tok):
            out.append(tok if tok.strip() == "—" else ". ")
            continue
        words = tok.split(" ")
        fixed = []
        for i, w in enumerate(words):
            core = re.sub(r"[^A-Za-z']", "", w)
            if not core:
                fixed.append(w)
                continue
            if len(core) > 1 and core[0].isupper() and core[1].isupper():
                fixed.append(w)
                continue
            if core[0].isupper() and core.lower() not in SMALL_WORDS:
                fixed.append(w)
                continue
            if i == 0:
                fixed.append(w[0].upper() + w[1:])
            elif core.lower() in SMALL_WORDS:
                fixed.append(w.lower())
            else:
                fixed.append(w[0].upper() + w[1:])
        out.append(" ".join(fixed))

    result = "".join(out).strip()
    result = re.sub(r"\s+—\s+", " \u2014 ", result)
    return re.sub(r"\s+", " ", result).strip()


def score_title(title, pkg):
    t = title.strip()
    low = t.lower()
    notes = []

    curiosity = 0
    if "?" in t:
        curiosity += 10
        notes.append("poses a question")
    if re.search(r"\b(then|until|but|except|and nobody|only|already|still)\b", low):
        curiosity += 12
        notes.append("turn-word")
    if re.search(r"\.\s|\s\u2014\s", t):
        curiosity += 8
        notes.append("two-clause structure")
    if pkg.get("contradiction") and pkg["contradiction"].lower()[:22] in low:
        curiosity += 10
        notes.append("contains the contradiction")
    if pkg.get("twist") and any(w in low for w in pkg["twist"].lower().split() if len(w) > 5):
        curiosity += 6
        notes.append("hints at the twist")
    curiosity = min(curiosity, 40)

    specificity = 0
    if pkg.get("number") and pkg["number"] in t:
        specificity += 10
        notes.append("has a number")
    if re.search(r"\b(blood|bone|iron|salt|ash|seal|coffin|crypt|fjord|lake|net|wound|scar|skull|tide|pyre|wrist|arterial)\b", low):
        specificity += 8
        notes.append("concrete physical noun")
    if pkg.get("creature_or_encounter") and pkg["creature_or_encounter"].lower() in low:
        specificity += 7
        notes.append("names the creature")
    if pkg.get("betrayer") and pkg["betrayer"].lower() in low:
        specificity += 5
        notes.append("names the betrayer")
    specificity = min(specificity, 25)

    stake = 0
    if re.search(r"\b(die|dead|kill|burn|drown|lose|lost|save|sacrifice|break|broke|sealed|bleed|starve|wake|wakes)\b", low):
        stake += 12
        notes.append("life-stakes verb")
    if pkg.get("stake"):
        stake_words = {w for w in pkg["stake"].lower().split() if len(w) > 3}
        if len(stake_words & set(low.split())) >= 2:
            stake += 8
            notes.append("stake echoed")
    if pkg.get("deadline") and any(w in low for w in pkg["deadline"].lower().split() if len(w) > 4):
        stake += 5
        notes.append("deadline present")
    stake = min(stake, 20)

    # Mobile feed truncation lands around 60 chars, not 55. The first clause
    # must fit inside that window; the second clause is a bonus, not a loss.
    n = len(t)
    if n <= 60:
        mobile = 15
    elif n <= 75:
        mobile = 13
        notes.append(f"second clause partly truncated on mobile ({n} chars)")
    elif n <= 90:
        mobile = 9
        notes.append(f"second clause truncated on mobile ({n} chars)")
    elif n <= MAX_CHARS:
        mobile = 5
        notes.append(f"second clause lost on mobile ({n} chars)")
    else:
        mobile = 0
        notes.append(f"exceeds {MAX_CHARS} chars ({n})")

    penalty = 0
    for w in PENALTY_WORDS:
        if w in low:
            penalty += 8
            notes.append(f"clickbait word: {w}")
    for w in VAGUE_CAST:
        if w in low:
            penalty += 15
            notes.append(f"vague cast: {w}")
    if re.search(r"[.!?]\s+[a-z]{3,}", t):
        penalty += 6
        notes.append("lowercase word after clause break")

    total = max(0, min(100, curiosity + specificity + stake + mobile - penalty))

    return {
        "title": t,
        "chars": n,
        "score": total,
        "breakdown": {
            "curiosity": curiosity,
            "specificity": specificity,
            "stake": stake,
            "mobile": mobile,
            "penalty": -penalty,
        },
        "notes": notes,
    }


def generate(pkg):
    seen = set()
    out = []
    skipped = []
    for tmpl, required in TEMPLATES:
        missing = [f for f in required if not pkg.get(f)]
        if missing:
            skipped.append({"template": tmpl, "missing": missing})
            continue
        try:
            raw = tmpl.format(**pkg)
        except KeyError as e:
            skipped.append({"template": tmpl, "missing": [str(e)]})
            continue
        t = title_case(raw)
        if not t or t.lower() in seen:
            continue
        seen.add(t.lower())
        if len(t) > MAX_CHARS:
            continue
        out.append(score_title(t, pkg))
    return sorted(out, key=lambda r: r["score"], reverse=True), skipped


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("package")
    ap.add_argument("--top", type=int, default=10)
    ap.add_argument("--append-tag", action="store_true")
    ap.add_argument("--min-score", type=int, default=55)
    ap.add_argument("--show-skipped", action="store_true",
                    help="list templates skipped for missing package fields")
    args = ap.parse_args()

    pkg = json.loads(Path(args.package).read_text(encoding="utf-8-sig"))
    ranked, skipped = generate(pkg)
    top = ranked[: args.top]

    if args.append_tag and pkg.get("runtime_tag") and top:
        tagged = f"{top[0]['title']} | {pkg['runtime_tag']}"
        if len(tagged) <= MAX_CHARS:
            top[0]["title"] = tagged
            top[0]["chars"] = len(tagged)

    best = ranked[0]["score"] if ranked else 0
    result = {
        "candidates_generated": len(ranked),
        "templates_skipped": len(skipped),
        "best_score": best,
        "meets_threshold": best >= args.min_score,
        "threshold": args.min_score,
        "top": top,
        "rejected_below_threshold": [r["title"] for r in ranked if r["score"] < args.min_score],
    }
    if args.show_skipped:
        result["skipped"] = skipped

    print(json.dumps(result, indent=2))
    return 0 if best >= args.min_score else 1


if __name__ == "__main__":
    sys.exit(main())
