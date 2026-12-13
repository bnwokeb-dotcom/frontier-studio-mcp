# Grand Dialogue — Baseline Report (RED phase, 2026-12-13)

Method: every dialogue line in the staged corpus extracted from shot
JSONs (Frontier_Studio x2 films, studio_data x2 films) and scored
against the kill-list markers: antithesis/motto shape, tactic absence,
speaker interchangeability, concrete-detail density, exposition to an
intimate. This is the without-skill baseline the upcoming skill must
beat; eval prompts live in `evals.json` (same file).

## Corpus verdicts

| Line | Film | Flags | Verdict |
|---|---|---|---|
| "A god does not die when you break its bone. It dies when you make it beg." | Heart of Colossus | antithesis motto, universal subject, no tactic, no circumstance | FAIL — trailer copy |
| "Small men always bring iron to a conversation about blood." | Heart of Colossus | antithesis motto, aphorism register identical to Corvus lines | FAIL — interchangeable |
| "Tell the Emperor his empire ends at this anvil." | Heart of Colossus | motto as closing line, unearned | FAIL |
| "you still smell of sulfur and treason" | Heart of Colossus | purple metaphor pair, poster copy | FAIL |
| "It floats, Maya. Just like us." | Paper Boats | greeting-card simile, no tactic, sentiment stated not enacted | FAIL (borderline) |
| "Everything goes to Meridian Holdings. Sign it tonight, and the family is clean." | Last Deal | corporate abstraction ("clean"), Elias idiolect (signature-measured) not yet in the words | WEAK PASS |
| "Whose name is on the Meridian filings, Dad?" | Last Deal | concrete object (filings), tactic = test; name-drop "Dad" twice in corpus | PASS |
| "I signed it away from you a year ago, Dad. You were already dying." | Last Deal | irreversible reveal, plain syntax, tactic = end the negotiation | PASS — best line in corpus |
| "You always were the better accountant." | Last Deal | specific trade compliment as surrender; Elias voice (numbers) | PASS |
| "Mom. I met him. He made me a paper boat." | Paper Boats | fragments fit Maya; concrete object | PASS |
| "Show me the boy." | Snow Wyrm | plain, procedural, king's law-in-one-line | PASS — model for the register |

## Pattern summary

- 5/14 lines fail outright, all concentrated in the prestige-mythic
  film — grandeur pressure produces mottoes exactly where the genre
  demands weight. Last Deal's plain procedural register is the healthiest.
- Blind separation: Corvus and Colossus lines are mutually assignable
  (same aphoristic register, same sentence shapes) — estimated ≥3
  errors in 4 lines. FAIL against the ≤1 standard.
- Concrete details (filings, paper boat, anvil plate in shot 05's
  stage direction but not its line) carry the passing lines; abstract
  nouns (blood, treason, empire) carry the failures.
- No line in the corpus attempts interruption, incompletion, or
  answering a different question than the one asked — symmetrical
  turn-taking throughout, the top structural tell.

## RED conclusion

Baseline behaviour confirmed: without idiolect locks and tactic
discipline, the writer defaults to quotable compression. The skill
(GREEN) must specifically defeat: antithesis mottos, interchangeable
registers, abstraction without circumstance, and symmetrical cadence —
measured by the five assertions in evals.json.
