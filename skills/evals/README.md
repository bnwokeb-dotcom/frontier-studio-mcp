# Production-skill evals

Deterministic eval definitions for the seven production skills in
`.agents/skills/` (mythic-story-architect, creature-character-designer,
subtext-screenplay-writer, mythic-cinematographer-dp,
soundstage-post-supervisor, youtube-packaging-director,
frontier-mcp-producer) — machine-gradable, the counterpart to
`skills/grand-dialogue/evals/`.

## Layout

- `<skill>/evals.json` — per skill: 2 cases with `prompt`, `expected_output`,
  and `checks` (`contains` / `not_contains` / `regex`, case-insensitive).
  Checks use positive, skill-law vocabulary so a faithful output can pass
  them; they pin presence of the law's artifacts, not prose quality.
- Trigger-accuracy matrix: `.agents/skills/trigger_evals.json`
  (20 prompts: positive + near-miss distractors across all 7 skills).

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

Definitions + grader shipped with tests (`test/skills-eval.test.ts`,
`test/skills-scripts.test.ts`).

- 2026-12-21: eval definitions + grader shipped for the original five skills.
- 2026-12-22 measured run: 34/34 checks with-skill vs 27/34 baseline; the full
  run lives under `skills/eval-runs/` (the first partial capture at
  `skills/eval-runs/2026-12-21-partial/` has all baseline outputs and no
  with-skill outputs because generation hit a provider usage limit).
- 2026-12-23: the two new skills (`creature-character-designer`,
  `frontier-mcp-producer`) received eval definitions, and the YouTube skill
  evals moved to `youtube-packaging-director`; **live generation for these
  new cases is pending**.

Run outputs live under `skills/eval-runs/` (never inside `skills/evals/`:
the grader treats every directory there as a skill definition).
