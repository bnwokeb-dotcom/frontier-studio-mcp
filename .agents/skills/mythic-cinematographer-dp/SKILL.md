---
name: mythic-cinematographer-dp
description: Use when turning scripted scenes into camera blocking, shot plans, framing, lens choice, lighting setups, or image-to-video (I2V) prompts for dark mythological AI films. Also use when diagnosing why footage looks wrong: stiff talking heads, muddy or orange lighting, floating camera, flat depth, flickering, or generic-looking renders. Do not use for story outlining, dialogue line polishing, or YouTube thumbnail titles.
---

# Mythic Cinematographer (DoP — Anti-Uncanny & Fast-Cut I2V Standard)

Produce **theatrical, uncanny-free AI cinematography** (*Sicario* × *Dune* × *The Northman*) structured for fast `3–5s` real-time YouTube editing and clean **Nano Banana 3 + Omni Flash 1.2 / Veo 3.1 / MiniMax H3** generation.

## Required Shot Plan Structure (Every Shot)
1. **Lens & Cut Job:** `24mm` Wide Geography · `35mm` Moving/Interior Two-Shot · `50mm` OTS / Procedure / Macro-Safe Insert (prefer `50mm` over `85mm` when models flicker `3x` on tight macro).
2. **Spatial & Continuity Lock:** State `sequence` `geo_block`, `camera_side` (`180°` preserved), `eyeline_target`, `seed` (locked per sequence), and `max_foreground_subjects <= 2` (`0` crowd blobs).
3. **3-Layer Parallax:** Specify `Foreground Occluder` + `Midground Subject` + `Deep Background` on every moving shot so footage never floats like drone CGI.
4. **Lighting & Sensor Hygiene:**
   - Default to **overcast `5600K` daylight** or **single high directional skylight shaft** (`8:1` contrast, pale background mist for `50%+` silhouette legibility — **NO teal/orange cave mud**).
   - Close stills with: `clean 35mm anamorphic digital sensor capture, uneven weathered skin with pores and fatigue, damp material wear, zero cross-hatching, zero mesh lines`.
   - **BANNED TOKENS:** `8K`, `65mm`, `masterpiece`, `hyperrealistic`, `Unreal Engine`, `glowing runes`, `flawless skin`, `dramatic`, `cinematic lighting`.
5. **I2V Motion-Only 3-Channel Format (For Staged First Frames):**
   When animating a locked `plate.png` / staged first frame, write **ONLY motion** — never re-describe the room:
   - `Camera:` one single move (or `locked tripod`)
   - `Subject:` one clear real-time mechanical verb (zero slow-mo brawls)
   - `Environment:` wind, rain, dust motes, cloak hem, flame flicker
   - `Audio:` separate sentence describing ambient/Foley; speech uses **colon form without quotes** (`Kaelen says: Stop touching it.`)
   - `Negative:` bare nouns only (`blur, extra fingers, flickering, glowing eyes, cross-hatching` — never `"no/don't"`).

## Deterministic Prompt Compiler (Mandatory — Never Hand-Write A Payload)

Prose guidance cannot guarantee a model-optimal prompt. Compile it:

```bash
python scripts/prompt_compiler.py <shot.json> --model all
```

The compiler refuses any shot that violates the schema, and emits genuinely different payloads per lane:

| Model | Payload shape it enforces |
| --- | --- |
| **Omni Flash 1.2** | Scope → subject → action → setting → camera → lighting → **explicit audio** (omit audio and the model invents generic ambience) |
| **Veo 3.1** | With first+last frame, describes **only the transition** — re-describing frames triggers a cheap crossfade fallback |
| **Nano Banana 3** | Narrative brief + explicit layer decomposition + hex palette + references assigned jobs by index |
| **MiniMax H3** | Motion only — subject → environment reaction → camera **sentence** → lighting (bracket tags are legacy syntax) |

**Hard refusals (the compiler exits non-zero):**
- more than one `camera_move` or more than one `subject_verb` in a single clip
- a moving shot with no `parallax` layers
- a creature shot with no `gesture_id`
- `chain_depth > 3`
- any banned token anywhere in the shot object

**Shot object schema (minimum):** `shot_id`, `lens_job` (`geography|two_shot|dialogue|insert|reaction|scale|intimacy`), `camera_move`, `subject_verb`, `parallax{foreground,midground,background}`, `lighting`, `duration_s`, `seed`, `has_creature`, `gesture_id`, `chain_depth`.

## Camera Language Library (Pick By Emotional Job, Not By Look)

Thirty named setups are catalogued with lens, height, movement, emotional job, the specific way each one fails in AI generation, and a ready-to-emit prompt fragment. Cover: reveal, dread, intimacy, scale, pursuit, aftermath, decision, betrayal, mercy, threshold.

**The four rules that make them work:**
1. One setup per clip — two camera ideas in one `3–5s` generation produces mush.
2. Locked is a choice, not a default — 19 of the 30 are locked, because stillness is the cheapest realism you can buy.
3. Never describe the room in an I2V prompt — the plate already carries it, and re-describing causes drift.
4. Motivated over impressive — if you cannot name why the camera moves in one sentence, use a locked frame.

## Anti-Uncanny Dialogue Blocking (Kill Portrait Lip-Flap)
- **BANNED:** Two consecutive `4.5s+` chest-up frontal talking portraits (`65mm` face-on reciting lines).
- **REQUIRED:** Shoot `>= 50%` of spoken lines via **`50mm` OTS**, **3/4 profile**, **mid-task hands/body**, or **listener reaction cuts** with `0.3s` J/L audio pre-lap.
- **Chain Cap:** Never chain `> 2–3` consecutive `tail_frame.png` extensions without re-anchoring to a canonical staged frame.

## Baseline Failure Counters
| RED Baseline Mistake | Required Fix |
| --- | --- |
| `85mm` macro with `smooth rack focus` between blade & moving charm | Split into two clean `50mm` locked cuts (`Insert A: blade mark` -> `Insert B: relic`). |
| Dark cave + blue shaft + bright orange torches | Single cool skylight shaft against pale wet limestone mist; brazier bounce `< 15%`. |
| Stacking sword draw + glare + push-in + coat flare in one shot | One mechanical verb + one camera move per `3–5s` clip. |
| Re-describing costume and room in an I2V prompt | Motion only; the plate carries identity. |

## Red Flags — Stop And Re-Plan
- A shot object with two camera moves, or two subject verbs
- Any creature shot with no `gesture_id`
- `8K`, `masterpiece`, `hyperrealistic`, `Unreal Engine`, `glowing runes`, `flawless skin` anywhere in a prompt
- More than two foreground subjects in a `150px`-legible composition
- A push-in you cannot justify in one sentence

**Reference:** Load [camera_language_library.md](references/camera_language_library.md) for the 30 named setups and the setup→`lens_job` mapping, and [optical-and-creature-specs.md](references/optical-and-creature-specs.md) for lighting suffixes and combat-by-cut matrices.  
**Next Skills:** `soundstage-post-supervisor` & `youtube-packaging-director`.
