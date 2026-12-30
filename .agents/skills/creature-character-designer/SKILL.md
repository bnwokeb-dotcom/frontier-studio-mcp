---
name: creature-character-designer
description: Use when designing a monster, creature, nonhuman humanoid, or human protagonist, or when auditing scene JSON, prop counts, wardrobe, and continuity ledgers for dark mythological films before image sheet generation. Do not use for writing dialogue or configuring MCP servers.
---

# Creature & Character Designer

The creature is a woman (bench T3): a human face, hair, and ONE wrong part. She must read at 150px and meet the human by eye line.

**Memory law (`eterra-bench` §6):** AI distortion is a *memory* problem — text descriptions fit hundreds of faces. **Consistency and performance are one problem:** a face that drifts resets empathy to zero on every cut. Lock a multi-angle visual identity anchor (`sheet.png`), never re-describe her from scratch in text-only shots.

## Per-character contract — 5 blocks, before `asset_register`
1. **Identity & silhouette** — height, asymmetric scars, weathered wardrobe. Humans carry imperfection markers: fatigue, chapped lips, wind-red knuckles, stray damp hair.
2. **Face first** — wet corneal eyes, readable emotion, no glowing LED eyes, no faceless core. Surface: dry chalk bone against oil sheen, subsurface scatter.
3. **Biological markers** — `iris_hex`, `bone_structure`, `signature_marks`, `ancestry`, `locomotion`, `height_cm`.
4. **Voice & acting** — calm measured register, or non-verbal breath/clicks; never a stock lion roar; 3 suppressed behaviours.
5. **Wardrobe & prop ledger** — `in + gained - lost - destroyed == out`; forbidden anachronisms listed per character.

## The 7 memetic checks (all must pass)
Single-stroke silhouette · reads at 150×84 in under 1 s · EXACTLY ONE uncanny-human tell · one wrong proportion · a want aimed at the human, in one sentence · a named library of 5 gestures · mass and wetness (water displacement, breath fog, dents, footfall).

The 5 gestures are locked as reference plates; every creature shot carries a `gesture_id` — `prompt_compiler.py` rejects a shot without one.

## Gates (deterministic)
```bash
python scripts/continuity_ledger.py <ledger.json>   # prop math, carry-over, anachronism, >3 foreground subjects
python scripts/bond_ledger.py <bond.json>           # debt monotonic to one midpoint crossing, 2 cost beats before care, 1 unseen sacrifice, zero spoken declarations
```

## Banned
Faceless glowing orbs, trees or mist · "flawless, stunning, gorgeous model" descriptors · overwriting an approved `sheet.png` (version it; QC: mean luma > 20, non-uniform, subject present).

**Reference:** [creature-anatomy-and-dna.md](references/creature-anatomy-and-dna.md) · **Next:** `subtext-screenplay-writer`.
