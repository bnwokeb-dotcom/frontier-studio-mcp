---
name: mythic-story-architect
description: Use when conceiving, outlining, or breaking a 16-30 minute dark mythological YouTube movie: premise, bond core, act structure, beat sheet, pressure map, cold-open plan, or sequel debt, before any scene or shot is written. Do not use for line-level dialogue, camera lens tables, or thumbnail design.
---

# Mythic Story Architect

One solo human. One taboo place. One woman-creature with a claim on him — on screen inside 1:30, and the claim never lets go. Numbers: `eterra-bench`.

## Story contract (in order)
1. **Premise & bond core** — named solitary human + taboo place/relic + mythic force + a bond under threat. No plural casts.
2. **Cold open (bench O1–O4 + retention cliffs)** — defend `0:30` (`60–80%` packaging match) with a human face reacting by `0:20` and creature/eye by `0:40`; defend `1:00` (`50–70%` premise) with the first turn inside `1:30`. Zero text cards; open on an image, never narration. Direct face-to-face reveal before `2:00`.
3. **Pressure map (17–22 min)** — reversal every `90–120 s` · midpoint flip at `~50%` (holds the `35–55%` cliff) · false sanctuary at `~75%` · climax cost the lead cannot refund · unpaid debt in the last `30 s`.
4. **The boring-scene test (`eterra-bench` §6):** before committing to spectacle, write one quiet two-person scene where want + suppression carry the tension with zero effects. If it falls flat, the premise is hollow.
5. **Continuity math** — headcounts and props per scene: `../creature-character-designer/scripts/continuity_ledger.py`.

Optional depth, not a gate: the 7-vector world OS in [treaty-os-and-pressure-map.md](references/treaty-os-and-pressure-map.md).

## Banned
- plural casts ("2 Friends", "a group of explorers"), generic "Creatures", "Nothing Is as It Seems"
- narrated lore dumps, "DO NOT UNSEAL" signs, legal-clerk loopholes
- cute pet monsters, tame dragon buddies, crowd battles, faceless glowing cores
- an ending with nothing owed — no unpaid debt, no episode 2

## Retention gate (mandatory, before any spend)
```bash
python scripts/retention_scorer.py <beats.json> --min-score 70
```
Enforces: wrongness beat inside 15 s · direct reveal before 2:00 · a new question every ≤ 90 s, never more than 5 open · 3 plants and 3 payoffs · no exposition block > 15 s · 2 cost beats before the first care beat · unpaid debt last. `exit 0` = cleared to script.

**Reference:** [treaty-os-and-pressure-map.md](references/treaty-os-and-pressure-map.md)
**Next:** `creature-character-designer`, then `subtext-screenplay-writer`.
