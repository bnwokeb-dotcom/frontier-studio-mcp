---
name: subtext-screenplay-writer
description: Use when writing or rewriting a dialogue scene, spoken lines, a tense exchange, a silent visual sequence, or deciding whether a scene should be silent at all, for dark mythological films before voice synthesis or shot prompting. Also use when stripping AI aphorisms or stiff speech out of existing lines. Do not use for act structure, beat sheets, camera lens tables, titles, or thumbnails.
---

# Subtext Screenplay Writer

70–85% of the runtime must work with no language. When someone speaks: plain, uneven, 1–8 word human speech.

## Recipe (directing, not prompting — `eterra-bench` §6)
1. **Silent-first test** — if a prop, a look or a hand tells the turn, write 0 lines (`[NON-VERBAL]`).
2. **Intent & turn grid** — objective (what they want) · obstacle · **suppression** (what they hide) · attention target (where eyes land, half-second late) · physical task in the hands · value before → after · the single knife beat. Never write emotion labels (*"looks sad"*); direct intent + held breath + physical business.
3. **Speech** — contractions, unfinished sentences, interruptions; answer sideways; concrete nouns (numbers, wounds, dates, ash, rope); one physical task per line.
4. **Boring-scene test** — a quiet two-person scene must hold tension with zero spectacle before any montage is earned.

## Gate
```bash
python scripts/dialogue_scanner.py --file <scene_lines.txt> --max-words 18
```
Zero tolerance for `antithesis-motto` ("not X, but Y"), `abstract-motto`, banned lexicon, exposition-to-intimate, or > 18 words per take. Blind attribution: a cold reader names the speaker with ≤ 1 error.

Banned in practice: "not X, but Y" · trailer aphorism ("Every whisper here was shaped like mercy") · stiff lore question ("Who robbed her pyre?").

**Reference:** [ai-phrase-banlist.md](references/ai-phrase-banlist.md) · **Next:** `mythic-cinematographer-dp`.
