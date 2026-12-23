---
name: subtext-screenplay-writer
description: Use when writing or rewriting a dialogue scene, spoken lines, a tense exchange, a silent visual sequence, or deciding whether a scene should be silent at all, for dark mythological films before voice synthesis or shot prompting. Also use when stripping AI aphorisms or stiff speech out of existing lines. Do not use for act structure, beat sheets, camera lens tables, titles, or thumbnails.
---

# Subtext Screenplay Writer (Visual-First & Natural Human Speech)

Write **mute-readable cinema** where **70–85% of runtime works with zero language** (proving global reach like *Relatos de Eterya*'s `6.86M` non-verbal hit). When characters *do* speak, write **plain, uneven, natural human conversation** — never AI trailer aphorisms, never `"not X, but Y"` antitheses, never symmetrical speeches.

## Scene Construction Recipe (In Order)
1. **Silent-First Test:** Decide first if the scene needs *any* dialogue. If physical action, props, and eye contact tell the turn cleanly, write **0 lines** (`[NON-VERBAL]` — global reach, zero lip-flap uncanny valley).
2. **Scene Turn Grid (Required if speaking):** Declare `Objective` · `Obstacle/Tactic` · `Physical Task Business` · `Value Before -> After` · `Single Knife Beat` (the one line or gesture where the real stake lands).
3. **Natural Human Dialogue Rules:**
   - **Contractions & Friction:** Use plain spoken English (`didn't`, `won't`, `look`, `hold on`), **unfinished sentences** when pressured, **interruptions**, and **1- to 8-word fragments**.
   - **Answer Sideways:** Powerful speakers answer a *different* question or state a mundane task; desperate speakers answer too fast.
   - **Concrete Over Abstract:** Talk about *tangible objects, numbers, wounds, dates, wet ink, ash, locks* — never abstract essays about `"destiny"`, `"mercy"`, `"the leash"`, or `"the blight"`.
   - **One Task Per Line:** Give every speaker and listener physical hand business while talking (scraping wax, pulling a rope, tending a burn).

## Deterministic AI-Slop Scanner Gate (Mandatory)
Every spoken scene MUST be checked with the bundled zero-dependency scanner before locking:
```bash
python scripts/dialogue_scanner.py --file <scene_lines.txt> --max-words 18
```
- **Zero tolerance** for `antithesis-motto` (`"not X, but Y"` / `"You're not starving a monster; you're renewing your leash"`), `abstract-motto`, `banned-lexicon`, `exposition-to-intimate`, or `too-long` (`> 18` words/take).
- **Blind Attribution Check:** Strip speaker names; a cold reader must correctly identify speakers with `<= 1` error (if every character sounds equally articulate, rewrite voices immediately).

## Hard Prohibitions & Baseline Rationalization Table
| Baseline Failure Found in RED Eval | Fix |
| --- | --- |
| *"These aren't containment seals, Kaer. They're tap-lines."* | Classic AI `"not X, Y"` reveal. Show the pipe pumping golden sap; let her say *"Look under the seam."* |
| *"Every whisper down here was shaped to sound like mercy..."* | Trailer aphorism / purple prose. Replace with plain human warning: *"Stop touching it."* |
| *"That silver burned at Ashenford. Who robbed her pyre?"* | Stiff lore-exposition line. Replace with reaction + 4 plain words: *"Where'd you get that?"* |
| Every character delivers polished 12-word complete sentences | Break loser sentences, add `[BEAT — no answer]`, differentiate cadence sharply. |

**References:** [worked-script-rewrites.md](references/worked-script-rewrites.md) (before/after diffs + TTS cues) · [ai-phrase-banlist.md](references/ai-phrase-banlist.md).  
**Evals:** Golden test cases in [../../../skills/evals/subtext-screenplay-writer/evals.json](../../../skills/evals/subtext-screenplay-writer/evals.json).  
**Next Skill:** `mythic-cinematographer-dp` once scanner returns `passed: true`.
