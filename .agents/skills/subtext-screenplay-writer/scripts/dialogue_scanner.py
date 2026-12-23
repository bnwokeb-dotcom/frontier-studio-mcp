#!/usr/bin/env python3
"""Deterministic dialogue quality & AI-slop scanner (zero external dependencies).

Mirrors src/dialogue/scan.ts in frontier-studio-mcp and adds:
- spoken word-count check against shot duration (<= 18 words default, ~2.6 wps ceiling)
- antithesis-motto and abstract-motto detection
- banned HR/therapy/screenwriting/LLM phrasing
- exposition-to-intimate detection
- optional per-character DNA banish list
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

BANNED_PHRASES = [
    "i need you to understand",
    "i hear you",
    "hold space",
    "process this",
    "that's not okay",
    "boundaries",
    "let's circle back",
    "going forward",
    "at the end of the day",
    "with all due respect",
    "i'm not going to lie",
    "i'm not gonna lie",
    "to be honest with you",
    "let me be clear",
    "the reality is",
    "it is what it is",
    "i'm just saying",
    "you have no idea",
    "do you have any idea who i am",
    "this isn't over",
    "you'll regret this",
    "we need to talk",
    "there's something you should know",
    "i think we both know",
    "perhaps you misunderstand",
    "let's not pretend",
    "nothing is as it seems",
    "for centuries",
    "in a world where",
    "this ends tonight",
]

EXPOSITION_PHRASES = [
    "you remember when",
    "as you know",
    "like i told you",
    "we both know",
    "remember when we",
    "you recall how",
]

ABSTRACT_NOUNS = [
    "god",
    "gods",
    "empire",
    "blood",
    "treason",
    "destiny",
    "fate",
    "justice",
    "vengeance",
    "power",
    "darkness",
    "evil",
    "mercy",
    "whisper",
    "blight",
    "leash",
    "curse",
    "soul",
]

UNIVERSAL_QUANTIFIERS = [
    "always",
    "never",
    "every",
    "everyone",
    "no one",
    "all men",
    "small men",
]


def sentences_of(line: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", line.strip()) if s.strip()]


def is_antithesis(line: str) -> bool:
    if re.search(
        r"\b(?:not|isn't|aren't|wasn't|weren't|don't|doesn't|didn't)\b[^,;.]{0,80}[,;]\s*(?:but|it's|it is|they're|they are|you're|you are|we're|we are)\b",
        line,
        re.I,
    ):
        return True
    sents = sentences_of(line)
    if len(sents) < 2:
        return False
    first = sents[0].lower()
    negated = bool(
        re.search(
            r"\b(does not|do not|did not|never|is not|isn't|are not|aren't|were not|weren't|was not|wasn't|don't|doesn't)\b",
            first,
        )
    )
    later_reframe = any(
        re.match(r"^(it|that|they|it's|that's|they're|you're|we're)\b", s, re.I)
        for s in sents[1:]
    )
    return negated and later_reframe


def is_abstract_motto(line: str) -> bool:
    lower = line.lower()
    words = [w for w in lower.split() if w]
    if len(words) > 16:
        return False
    abs_hits = [w for w in ABSTRACT_NOUNS if re.search(rf"\b{re.escape(w)}\b", lower)]
    q_hits = [w for w in UNIVERSAL_QUANTIFIERS if w in lower]
    return bool(abs_hits and q_hits)


def scan_line(
    line: str,
    banish: list[str] | None = None,
    max_words: int = 18,
    duration_s: float | None = None,
) -> dict[str, Any]:
    flags: list[str] = []
    lower = line.lower()
    clean_words = [w for w in re.sub(r"\[[^\]]+\]|<[^>]+>", "", line).split() if w]
    word_count = len(clean_words)

    for phrase in BANNED_PHRASES:
        if phrase in lower:
            flags.append(f'banned-lexicon:"{phrase}"')

    for word in banish or []:
        w = word.strip().lower()
        if w and re.search(rf"\b{re.escape(w)}\b", lower):
            flags.append(f'dna-banish:"{word.strip()}"')

    for phrase in EXPOSITION_PHRASES:
        if phrase in lower:
            flags.append(f'exposition-to-intimate:"{phrase}"')

    antithesis = is_antithesis(line)
    abstract_motto = (not antithesis) and is_abstract_motto(line)
    if antithesis:
        flags.append("antithesis-motto")
    if abstract_motto:
        flags.append("abstract-motto")

    if word_count > max_words:
        flags.append(f"too-long:{word_count}w>{max_words}w")

    if duration_s is not None and duration_s > 0:
        est_s = round(word_count / 2.6, 2)
        if est_s > duration_s:
            flags.append(f"duration-overflow:est_{est_s}s>{duration_s}s")

    return {
        "line": line,
        "word_count": word_count,
        "motto": antithesis or abstract_motto,
        "flags": flags,
        "passed": len(flags) == 0,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Scan dialogue lines for AI-slop tells.")
    parser.add_argument("--file", help="Path to JSON array of {line, speaker?, duration_s?} or plain text file (one line per utterance).")
    parser.add_argument("--line", action="append", help="Scan one or more literal dialogue lines.")
    parser.add_argument("--banish", nargs="*", default=[], help="Per-speaker banished words.")
    parser.add_argument("--max-words", type=int, default=18, help="Max spoken words per shot take.")
    args = parser.parse_args()

    items: list[dict[str, Any]] = []
    if args.line:
        for ln in args.line:
            items.append({"line": ln})
    if args.file:
        p = Path(args.file)
        raw = p.read_text(encoding="utf-8")
        if p.suffix.lower() == ".json":
            data = json.loads(raw)
            if isinstance(data, list):
                items.extend(data if all(isinstance(x, dict) for x in data) else [{"line": str(x)} for x in data])
            elif isinstance(data, dict) and "lines" in data:
                items.extend(data["lines"])
        else:
            for ln in raw.splitlines():
                stripped = ln.strip()
                if stripped and not stripped.startswith("#"):
                    # Strip leading "SPEAKER: " if present
                    stripped = re.sub(r"^[A-Z][A-Z0-9_ ]{1,25}:\s*", "", stripped)
                    items.append({"line": stripped})

    if not items:
        parser.error("Provide --line or --file.")

    results = [
        scan_line(
            str(it.get("line", "")),
            banish=it.get("banish", args.banish),
            max_words=args.max_words,
            duration_s=it.get("duration_s"),
        )
        for it in items
    ]
    failed = [r for r in results if not r["passed"]]
    report = {
        "total_lines": len(results),
        "failed_lines": len(failed),
        "motto_count": sum(1 for r in results if r["motto"]),
        "avg_words": round(sum(r["word_count"] for r in results) / len(results), 1),
        "passed": len(failed) == 0,
        "results": results,
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
