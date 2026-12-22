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

First partial run filed at `skills/eval-runs/2026-12-21-partial/`: 3 of 10
outputs captured (all baseline/without-skill; the with-skill generations hit
a provider usage limit). Baseline scored 9/34 checks; with-skill is 0/10
present. **No with-vs-without conclusion exists yet** — rerun generation
when quota is available and grade with
`node scripts/skills-eval.mjs skills/eval-runs/<date>/`.

Run outputs live under `skills/eval-runs/` (never inside `skills/evals/`:
the grader treats every directory there as a skill definition).
