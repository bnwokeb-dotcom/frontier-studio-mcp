# Directing-skill evals

Deterministic eval definitions for the five directing skills in
`.agents/skills/` (mythic-story-architect, mythic-cinematographer-dp,
subtext-screenplay-writer, soundstage-post-supervisor,
youtube-thumbnail-packaging-director) — the counterpart to
`skills/grand-dialogue/evals/`, but machine-gradable.

## Layout

- `<skill>/evals.json` — per skill: 2 cases with `prompt`, `expected_output`,
  and `checks` (`contains` / `not_contains` / `regex`, case-insensitive).
  Checks use positive, skill-law vocabulary so a faithful output can pass
  them; they pin presence of the law's artifacts, not prose quality.

## Running

1. For each case, generate the output **with** the skill loaded and save it to
   `<outputs>/<skill>/<id>.md`.
2. Generate the same case **without** the skill (fresh context, no SKILL.md)
   and save it to `<outputs>/<skill>/<id>.without.md`.
3. Grade:

   ```bash
   node scripts/skills-eval.mjs <outputsDir> --min-pass-rate 0.8
   ```

   The JSON report compares with-skill vs baseline pass rates per check.
   Rates are computed over ALL defined checks: missing outputs count in the
   denominator with zero passes, so omission cannot inflate the score.

## Status

Definitions + grader shipped with tests (`test/skills-eval.test.ts`).
Live model runs (step 1–2 generation) are **pending**: no baseline numbers
exist yet, and none are claimed. First live run should be filed as
`skills/evals/<skill>/iteration-1/` grading notes, mirroring grand-dialogue.
