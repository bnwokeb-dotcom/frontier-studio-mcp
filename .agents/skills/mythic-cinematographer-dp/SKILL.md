---
name: mythic-cinematographer-dp
description: Use when translating scripted scenes into camera blocking, creature visuals, lighting setups, Shot Table rows, or AI image/video prompts for grand Dark Mythological films.
---

# Mythic Cinematographer (DoP — Theatrical Anti-Uncanny Standard)

## Overview
Eliminate "plastic AI uncanny valley", muddy black gloom, and rubber fight-morphing by combining **Roger Deakins' surgical contrast (*Sicario*)**, **Greig Fraser's monumental architectural scale (*Dune*)**, **Robert Eggers' tactile mud-and-iron realism (*The Northman*)**, and **3-layer parallax blocking** across discrete `3–5s` real-time clips.

## Iron Laws — No Exceptions
1. **Kill Black-Mud Lighting:** Default exterior scenes to **high overcast chalk daylight (`5600K`)** or directional stone skylight shafts (`8:1` ratio). Never drown scenes in unmotivated orange campfire haze + neon fog; cap secondary brazier/torch bounce strictly `< 15%` key luminance so frames stay crisp at every screen size.
2. **Locked 5-Surface Mineral Palette:** Obsidian Basalt (`#0D0F12`), Weathered Limestone (`#9B978C`), Oxidized Bronze (`#8C6B3F`), Parchment/Bone (`#D6CEBE`), and max ONE saturated anomaly accent (`<= 5%` frame).
3. **Anti-Uncanny Human & Skin Law:** Never prompt *"flawless, stunning, model, photorealistic, hyperrealistic"*. Always specify **human imperfection**: uneven pores, chapped lips, wind-reddened knuckles, dark under-eye fatigue, stray damp hair, asymmetric scar tension, and sweat/soot in collar creases.
4. **Anti-Uncanny Dialogue Camera Blocking:** NEVER shoot `10s` frontal talking heads (exposes AI jaw/lip stiffness). Shoot dialogue through **Over-The-Shoulder (`50mm` OTS)**, **3/4 profile**, **silhouetted doorway frames**, **reaction close-ups**, and **physical task business** (binding leather, sharpening steel, pouring ash) with `0.3s` J/L audio cuts.
5. **Three-Layer Parallax & One Mechanical Vector Per `3–5s` Real-Time Clip:**
   - Every moving shot defines **foreground occluder** (wet pillar, hanging chain, rain-blurred doorframe) + **midground subject** + **deep architectural background**.
   - Max **one camera move** and **one primary mechanical action** per `3–5s` real-time clip (slow-motion combat is banned). Split action across `24mm Wide Geography -> 50mm Tactical Objective -> 50mm/85mm Macro Impact -> 50mm Reaction`.
6. **Anatomical Creatures + Wet Reflective Eyes:** Ban glowing LED monster eyes and smooth rubber slime. Require deeply recessed wet corneal lenses reflecting overcast sky/flame, localized crevice oil sheen vs dusty chitin/bone plates, and backlit translucent membranes.
7. **Purge Prompt Salad & Crowds:** NEVER write `65mm`, `8K`, `masterpiece`, `Unreal Engine`, `hyperrealistic`, `trending on ArtStation`. Cap foreground bodies to `1–2` hero subjects (`0` chaotic multi-limb crowd swarms) and close with `clean 35mm anamorphic digital sensor capture, zero cross-hatching or mesh lines`.
8. **Spatial & MCP Staging Discipline:** Lock 3D coordinates via `director_desk_stage`, freeze set geometry via `sequence_lock_geo`, pass content-QC-gated 3-panel headless turnarounds + world-scale staged keyframes (`strict_staging`) before any video render, and never exceed chain depth `2–3` without canonical re-anchor.

## Red Flags — Reject Prompt If Caught
| Uncanny / Slop Pattern | Why It Fails | Exact Fix |
| --- | --- | --- |
| *"Hero stands centered talking to camera for 8 seconds"* | Triggers dead-eye AI lip-flap uncanny valley | Switch to `50mm OTS` or profile mid-task + reaction cut + `0.3s` J/L audio overlap |
| *"Warrior blocks sword, spins, disarms two guards in slow motion"* | Multi-verb slow-mo causes limb fusion and rubber smear | Split into 4 real-time `3–4s` cuts via `shot_create` |
| *"Dark moody fog with glowing red eyes, 8K hyperrealistic"* | Crushes contrast to grey mud + triggers cross-hatching grid | Overcast chalk/skylight beam + wet sky-reflecting cornea + clean sensor suffix |
| *"Flawless face, smooth lighting"* | Plastic CGI skin | Prompt uneven pores, fatigue shadows, damp wool, cold breath vapor |

**OPTICAL & CREATURE SPEC SHEETS:** Read [optical-and-creature-specs.md](references/optical-and-creature-specs.md).  
**NEXT REQUIRED SKILLS:** `youtube-thumbnail-packaging-director` & `soundstage-post-supervisor`.