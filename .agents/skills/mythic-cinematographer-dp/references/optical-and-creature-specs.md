# Optical Lookbook, Anti-Uncanny Blocking & Creature Material Specs

## 1. Anti-Mud & Anti-Uncanny Lighting Suffixes (Paste Into `flow_prompt_plate` / `keyframe_build`)
- **Exterior Monumental Daylight (*Sicario × The Northman*):**
  > `Cold diffused overcast 5600K daylight cutting across rain-darkened basalt and pale weathered limestone walls, sharp 8:1 figure-ground silhouette separation, desaturated mineral slate and oxidized bronze palette, functional damp boiled wool and pitted iron wear, raw 35mm anamorphic digital sensor capture, uneven weathered skin with visible pores and under-eye fatigue, cold wind flush, zero cross-hatching, zero mesh lines, no neon fog.`
- **Subterranean Cathedral / Reliquary Vault (*Dune × The Last Witch Hunter*):**
  > `Single high narrow skylight shaft piercing wet carved basalt stone at 35 degrees, deep unlit obsidian vault edges with fine silver dust motes suspended inside the beam, cool 5600K shaft contrast against restrained tallow and iron-forge bounce (<15% luminance), clean 35mm anamorphic sensor texture, free of artificial orange mud haze.`

## 2. Three-Layer Parallax & Combat-by-Cut Matrix (`3–5s` Real-Time Clips)
Every moving shot MUST lock 3 spatial planes (`Foreground Occluder` + `Midground Subject` + `Deep Architecture`) and max `1` primary physical verb:
| Cut # | Framing / Lens | Single Physical Action Only | Chain / Plate Source |
| --- | --- | --- | --- |
| **Cut A** | `24mm Master Wide` | Foreground rain-slicked iron censer swaying left; Kaelen enters limestone nave toward sealed altar. | Sequence anchored `plate.png` |
| **Cut B** | `50mm OTS Medium` | Sentinel levels ashwood halberd across frame; Kaelen traps shaft cleanly beneath iron vambrace. | Same nave plate (zero continuous morph) |
| **Cut C** | `50mm/85mm Macro` | Scarred gauntleted thumb twists silver latch on reliquary lock; seal snaps open with escaping ember dust. | Staged insert (`staging_build`) |
| **Cut D** | `50mm Reaction` | Disgraced archivist recoils against damp pillar in shallow left foreground; Kaelen holds steady gaze right. | Tail frame or clean reaction plate |

## 3. Anti-Uncanny Dialogue Blocking (Never 10s Frontal Lip-Flap)
- Shoot dialogue in **50mm OTS**, **3/4 profile**, or **mid-task motion** (wiping blade oil, binding frost-stiff straps, pouring ash).
- Pre-lap audio by `0.3s` (`7–12` frames) across reaction shots so the audience reads human intent in the eyes while the voice lands.

## 4. Biomechanical Creature & Relic Dossier Template (`asset_register`)
- **Skeletal & Locomotion:** Elongated hunched thoracic curve, asymmetrical scarred right deltoid, heavy two-toe splayed heel displacing wet gravel.
- **Carapace & Hardware Integration:** Hammered bronze collar plate notched around three paired lateral breathing slits; leather strapping riveted directly to bone ridges.
- **Material Speculars:** Chalk-dusted matte shoulder plates; localized clear oil sheen along joint folds; restrained warm subsurface scatter on thin membranes when backlit.
- **Corneal Eye Spec:** Deeply recessed liquid-wet dark cornea with horizontal slit aperture reflecting overcast sky/practical flame (**never glowing LED eyes**).
- **Clean Role Contract (`shot_prompt_compile`):** `@char_id anchors anatomy, weathered wardrobe, and ocular spec verbatim; @loc_id anchors mineral stone, parallax layers, and motivated light only.`