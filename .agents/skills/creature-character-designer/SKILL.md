---
name: creature-character-designer
description: Use when designing a monster, creature, nonhuman humanoid, or human protagonist, or when auditing scene JSON, prop counts, wardrobe, and continuity ledgers for dark mythological films before image sheet generation. Do not use for writing dialogue or configuring MCP servers.
---

# Creature & Character Designer

Design **iconic, emotionally legible mythic creatures and weathered human leads** that anchor `20–24 min` stories and `150px` thumbnails — **zero faceless glowing-orb golems, zero plastic mannequins, zero "watch in the fishing net" continuity mistakes**.

## Character & Creature Output Contract
For every principal character or creature, output these exact 5 blocks before calling `asset_register`:
1. **Identity & Silhouette (`descriptor.md`):** Build, height (`cm`), asymmetric scars/marks, functional weathered wardrobe (damp boiled wool, pitted iron, salt-stained hems). For humans, explicitly include **imperfection markers**: uneven pores, under-eye fatigue, chapped lips, wind-reddened knuckles, stray damp hair.
2. **Expressive Creature Anatomy (if nonhuman):**
   - **Face First (Bondable):** Humans bond with *faces and eyes*, never faceless bark blobs or glowing chests. Pair **alien biology + readable emotion** (e.g., delicate iridescent fin-crests, translucent neck gills, webbed ears, curved brow plates, or weathered chitin framed around expressive wet eyes).
   - **Ocular Spec:** Recessed liquid-wet corneal lenses reflecting overcast sky/flame, moist sclera, horizontal/slit pupils. **Zero glowing LED eyes.**
   - **Surface Physics:** Dry chalky bone/plates contrasted against localized crevice oil sheen and backlit thin-membrane subsurface scatter.
3. **Biological Markers (`biological_markers.json`):** `iris_hex`, `bone_structure`, `signature_marks`, `ancestry`, `locomotion`, `height_cm`.
4. **Voice & Acting Anchor (`voice.md` + `acting.md`):** Cadence/register (calm measured baritone or expressive non-verbal breath/tracheal clicks — **never stock lion roars**), plus 3 suppressed physical behaviors (e.g., rubbing scarred left thumb, jaw clench, slow head tilt).
5. **Wardrobe & Prop State Ledger:** Track exact item counts per scene (`in + gained - lost - destroyed == out`) and **forbidden anachronisms** per character.

## Deterministic Continuity Gate (Mandatory)
Before committing sheet/plate renders, save the ledger as JSON and run:
```bash
python scripts/continuity_ledger.py <ledger.json>
```
Fix every returned prop math error, carry-over mismatch, wardrobe anachronism (e.g., modern wristwatch on a mythic creature inside a fishing net), or `> 3` foreground subject count.

## Memetic Creature Gate (7 Checks — All Must Pass)

A costume list is forgettable. **Five details is a costume; one wrong detail is a character.** Before `asset_register`, every creature must pass:

1. **Single-stroke silhouette** — outline drawable in one continuous stroke and still recognizable.
2. **`150px` read** — identifiable when shrunk to `150×84px` in under `1s`.
3. **Exactly one uncanny-human tell** — human teeth behind a fish jaw, a hand that hesitates before it grabs. One. Not zero, not five.
4. **One wrong proportion** — a measurement proving it is not a person in a suit.
5. **A want aimed at the human** — expressible in one sentence. A threat is a set piece; a need is a relationship.
6. **Gesture library of 5** — named, repeatable behaviors that recur across the film. Memes are gestures, not designs.
7. **Mass and wetness** — water displacement, breath fog, skin that dents, footfall that compresses ground.

Lock the 5 gestures as reference plates and feed them to every shot. Any creature shot without a `gesture_id` is rejected by `prompt_compiler.py`.

## Bond Gate (Mandatory)

A bond that is not recorded drifts, and a drifted bond is why audiences stop caring at minute 9:

```bash
python scripts/bond_ledger.py <bond.json>
```

Enforces: debt falls monotonically to a single midpoint crossing; `2` cost beats before the first care labour; at least one **unseen** sacrifice; one irreversible trust beat; asymmetry of knowledge; social prohibition set; zero declarations of affection in dialogue.

## Hard Prohibitions (From Baseline Audits)
- **NO** faceless glowing-core trees/rocks/mist monsters (`"concentric amber rings instead of eyes"`, `"bioluminescent sapphire core"`).
- **NO** *"flawless, stunning, gorgeous model, spotless armor"* descriptors.
- **NO** overwriting approved `sheet.png` files in place — version them, verify content QC (`mean luma > 20`, non-uniform, subject present), and prove scale in a **staged world-scale plate**.

**Reference:** Load [creature-anatomy-and-dna.md](references/creature-anatomy-and-dna.md) for the humanoid-mythic archetype matrix and sample JSON ledger.  
**Evals:** Golden test cases in [../../../skills/evals/creature-character-designer/evals.json](../../../skills/evals/creature-character-designer/evals.json).  
**Next Skill:** `subtext-screenplay-writer` (scripts) or `frontier-mcp-producer` (`asset_register` + `flow_prompt_sheet`).
