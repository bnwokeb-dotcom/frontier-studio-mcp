---
name: mythic-story-architect
description: Use when conceiving, outlining, or breaking a 16-30 minute dark mythological YouTube movie: premise, bond core, act structure, beat sheet, pressure map, cold-open plan, or sequel debt, before any scene or shot is written. Do not use for line-level dialogue, camera lens tables, or thumbnail design.
---

# Mythic Story Architect

Build **grand dark mythological storytelling** (*The Last Witch Hunter*, *Dune*, *The Northman*, *Avatar*) paired with **fast YouTube retention pacing** (*Relatos de Eterya* `6.8M–27M` view pattern): deep bond, ancient mystery, irreversible sacrifice, and an unforgettable encounter delivered before `2:00`.

**Violating the letter of these rules breaks retention and mythic weight.**

## Mandatory Story Output Contract (In Order)
1. **Premise & Bond Core:** Named solitary human + taboo place/relic + distinct nonhuman/mythic force + emotional bond under mortal threat.
2. **Mythic World OS (7 Vectors):** Fill the table from [treaty-os-and-pressure-map.md](references/treaty-os-and-pressure-map.md) (`Order · Ancient Pact · Relic/Craft · Biological Cost · Sacred Threshold · Moral Hypocrisy · Irreversible Price`).
3. **2-Minute Fast Cold Open (Zero Black Screen, Zero Creed VO):**
   - `0:00–0:05`: Wide establishing `2.39:1` location frame (real scale & weather).
   - `0:05–0:10`: Tactile macro prop insert (grounds physical reality immediately).
   - `0:10–0:18`: Human vulnerability / rapport beat (`4–5s` cuts).
   - `0:18–1:15`: First mystery breach (physical anomaly breaks expectations).
   - `1:15–2:00`: **Direct face-to-face creature/force reveal** — NEVER end `2:00` on a cut-to-black title card before the viewer sees the creature.
4. **20–24 Minute Pressure Map:** Visual/moral reversals every `90–120s`, Midpoint Truth Flip (`~50%`), False Sanctuary Trap (`~75%`), devastating climax cost, and surviving world residue (`universeLinks`).
5. **Prop & Cast Continuity Math Ledger:** Hand off exact headcounts/relics (validated via `../creature-character-designer/scripts/continuity_ledger.py` before scripting).

## Hard Prohibitions & Rationalization Table
- **NO** cute baby-pet monsters hidden under floorboards, tame dragon buddies, or legal-clerk loophole gotchas (`"Clause Four says three inches"`).
- **NO** vague plural casts (`"2 Friends"`, `"a group of explorers"`), generic `"Creatures"`, or `"Nothing Is as It Seems"` twists.
- **NO** narrated lore dumps (`"For 800 years..."`, `"Starve the root, spare the city"`) or `DO NOT UNSEAL` cliché warning signs.

| Baseline Excuse | Reality & Required Fix |
| --- | --- |
| *"A cut-to-black title card at 2:00 builds suspense."* | Viewers click away before the monster even appears. Deliver direct creature eye-contact inside `1:15–2:00`. |
| *"A recited creed voiceover explains the Order fast."* | Instant AI-slop tell. Show the Order's hypocrisy physically (e.g., fresh warm blood inside a sealed iron coffin). |
| *"Two friends discovering creatures feels grounded."* | On *Relatos de Eterya*, vague `"2 Friends / Creatures"` got **115K** views vs **6.8M–27M** for specific solo-human + iconic-creature hooks. |

## Red Flags — Stop and Re-Break
- Outline opens with `BLACK`, narration, or slow lore history
- Creature stays hidden past `2:00`
- Conflict relies on a technical/contractual loophole instead of human bond, oath, or betrayal
- Ending kills off all surviving world mystery instead of leaving `1` unpaid debt for Episode 2

## Deterministic Retention Gate (Mandatory — Run Before Any Spend)

A beat sheet that has not been scored is a guess. Score it before a single render dollar is committed:

```bash
python scripts/retention_scorer.py <beats.json> --min-score 70
```

The scorer enforces the mechanics that actually hold viewers:
- **Wrongness beat** inside the first `15s` — one small physical impossibility (ice that will not melt, a boat with no wake). Highest-ROI beat in the film.
- **Direct reveal** before `2:00`.
- **Loop density** — never more than `90s` with zero open questions, never more than `5` open at once.
- **Rewatch bait** — at least `3` plants and `3` payoffs, each payoff after its plant, never explained.
- **Exposition leakage** — no block over `15s`.
- **Cost before care** — at least `2` cost beats before the first `care_labour` beat.
- **Unpaid debt** at the end.

`exit 0` = cleared to script. `exit 1` = the beat sheet will lose viewers; fix it before writing scenes.

**Reference:** Load [treaty-os-and-pressure-map.md](references/treaty-os-and-pressure-map.md) for the full 7-vector template and `20–24 min` beat table.  
**Next Skills:** **REQUIRED:** `creature-character-designer` (dossier + ledger), then `subtext-screenplay-writer`.
