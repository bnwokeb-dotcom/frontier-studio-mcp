# Humanoid-Mythic Creature Anatomy, Character Bible v2 & Continuity Ledger Schema

## 1. Why *Relatos de Eterya* Creatures Hit `6.8M–27M` Views
Humans bond instantly with **expressive faces, eyes, and readable emotion** — never faceless tree blobs or glowing orbs:
- **Beauty + Menace Balance:** Delicate humanoid silhouette and expressive brow/eyes paired with unmistakable ancient biology (iridescent fin-crests, translucent gill slits, wet dermal scales, moss-crusted shoulders, webbed ears, bone ridges).
- **Scale & Power Asymmetry:** Towering pale alien/reptilian or lethal aquatic predator juxtaposed cleanly against one vulnerable human.
- **No Glowing LED Eyes:** Recessed wet corneal lenses reflecting overcast sky, water caustics, or tallow flame.

## 2. Humanoid-Mythic Design Template (`asset_register`)
```json
{
  "asset_id": "char_nereid",
  "kind": "character",
  "descriptor": "Slender 6-foot-2 aquatic humanoid female, translucent teal-grey skin with faint dark dorsal scales along cheekbones and forearms, delicate ribbed violet fin-crests sweeping back from temples instead of hair, flared webbed ears, recessed wet obsidian-amber eyes with sky reflections, three narrow breathing slits along collarbones that softly flare with breath, salt-stained wet linen wrap across waist, barefoot, zero modern jewelry.",
  "biological_markers": {
    "iris_hex": "#2B3A3D",
    "bone_structure": "elongated cheekbones, delicate tapered jaw, pronounced brow ridge",
    "signature_marks": "dorsal teal scale ridge across shoulders and pale harpoon scar on left forearm",
    "ancestry": "abyssal_freshwater_lineage",
    "locomotion": "silent fluid stride on land, serpentine torso tilt when alert",
    "height_cm": 188
  },
  "voice": "Non-verbal breathy resonance, soft throat clicks and low harmonic hums (zero human speech unless unlocked later).",
  "acting": "Unblinking watchful stillness; gill slits widen 0.5s before movement; subtle protective head-tilt toward trusted human."
}
```

## 3. Sample Continuity Ledger JSON (Validate with `scripts/continuity_ledger.py`)
```json
{
  "global_forbidden_items": ["wristwatch", "smartwatch", "sunglasses", "plastic bottle"],
  "forbidden_modern_or_anachronistic": {
    "char_nereid": ["ring", "bracelet", "boots", "zipper"]
  },
  "scenes": [
    {
      "scene_id": "sc01_lake_boat",
      "cast": ["char_tomas", "char_nereid"],
      "max_foreground_subjects": 2,
      "props": {
        "fishing_net": { "in": 1, "gained": 0, "lost": 0, "destroyed": 0, "out": 1 },
        "brass_lantern": { "in": 1, "gained": 0, "lost": 0, "destroyed": 0, "out": 1 }
      },
      "wardrobe": {
        "char_tomas": ["damp dark wetsuit", "olive fishing vest"],
        "char_nereid": ["salt-stained linen wrap", "barefoot"]
      }
    }
  ]
}
```
Notice how `continuity_ledger.py` immediately catches the exact ***"mother wearing a watch while caught in the net"*** mistake viewers spotted in *Relatos de Eterya*'s 6.86M-view hit!
