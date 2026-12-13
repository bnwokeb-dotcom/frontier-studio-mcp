# Grand Dialogue — Iteration 1 Grading (2026-12-13)

Method: 2 eval prompts × (with-skill / without-skill), fresh subagents,
same turn. Mechanical grading via `scanDialogueLine` with each speaker's
DNA banish list; structural checks by reading outputs.

| Run | Lines | Motto flags | Kill-list flags | Avg words/line | Unfinished loser sentences |
|---|---|---|---|---|---|
| eval1 Malic/Corvus WITH skill | 8 | 0 | 0 | 11.5 | 1 |
| eval1 Malic/Corvus baseline | 8 | 0 | 0 | 15.6 | 0 |
| eval3 King/Elara WITH skill | 6 | 0 | 0 | 14.7 | 1 |
| eval3 King/Elara baseline | 6 | 0 | 0 | 25.2 | 0 |

## Honest interpretation

- Both arms pass the scanner: the eval prompts embed the DNA records,
  which already force much of the differentiation. The scanner alone
  cannot distinguish the arms — it was built to convict the *old corpus*
  (which it does: 5/11 historical lines fail), not to rank prompted models.
- The skill's measurable gains: compression (avg line length −26% and
  −42%), performance scores present, exactly one knife line placed on a
  reaction beat, a written silence `[BEAT]` breaking turn symmetry, and
  unfinished sentences for the losing speaker — the #1 structural tell
  (complete sentences everywhere) appears in both baseline outputs and
  neither with-skill output.
- Blind attribution (qualitative): with-skill Corvus is fragments +
  measurements vs Malic's statute declaratives; baseline is also
  distinguishable but relies on content topics (counts) more than voice.

## Verdict

GREEN with contamination noted: skill improves structure and economy
beyond DNA-in-prompt alone. Next iteration must remove DNA from the
prompt and let the skill carry it (skill reads the DNA files itself) —
that isolates the skill's true contribution. Until then, claims are
capped at "measurable structural gain", not "dialogue solved".

## Snow Wyrm slice verification (same run)

Shots sc01-shot01..08 (41s opening sequence): all 8 dialogue lines
scanner-clean (0 motto, 0 flags), every shot fit=ok except shot02
wordless-by-design (silent). Longest line 5.2s/6s (shot07).
