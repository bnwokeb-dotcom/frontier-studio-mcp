---
name: mythic-cinematographer-dp
description: Use when turning scripted scenes into camera blocking, shot plans, framing, lens choice, lighting setups, or image-to-video (I2V) prompts for dark mythological AI films. Also use when diagnosing why footage looks wrong: stiff talking heads, muddy or orange lighting, floating camera, flat depth, flickering, or generic-looking renders. Do not use for story outlining, dialogue line polishing, or YouTube thumbnail titles.
---

# Mythic Cinematographer (DoP)

The shot object is the unit of work: one camera move (or `camera_preset`), one playable beat, **3–15 s**. Use `15 s` continuous takes or 1–2 clean editorial cuts inside a block when continuity demands it (never chop a 20-min film into 340 static 4 s orphans).

Every shot record must carry its own picture and intent: `action` = light source, corner/depth layers, body tension, what they want/suppress (never captions like *"he pleads; they look away"*); `camera.reason` = that shot's specific job — **never** a sequence-wide preset, and **never** park 90% of shots on `locked`.

**Anti-distortion camera law (`eterra-bench` §6):** drift/morph starts with extreme camera moves and unanchored framing. Keep moves smooth and single-direction (`push_in`, `pull_back`, `sideways_follow`, `crane_reveal`, `tension_tilt`); get energy from edit rhythm and performance. Lock lens, lighting preset, and `seed` per sequence.

## Shot object & MCP presets
`shot_id`, `lens_job` (`geography|two_shot|dialogue|insert|reaction|scale|intimacy`), `camera_move` (or `camera_preset`), `subject_verb`, `parallax{foreground,midground,background}`, `lighting`, `duration_s`, `seed`, `has_creature`, `gesture_id`, `chain_depth`.

- **Live MCP `camera_preset`s:** `crane_reveal`, `descent`, `locked_wide`, `orbit_reveal`, `pull_back`, `push_in`, `rack_focus`, `sideways_follow`, `tension_tilt`, `whip_pan`.
- **Lenses:** `24mm` geography · `35mm` moving/interior two-shot · `50mm` OTS, procedure, macro-safe insert (`85mm` macro flickers ~3×).
- **Light:** overcast `5600K` or one high skylight shaft, `8:1` contrast, pale mist for silhouette separation. No teal/orange mud.
- **Banned tokens:** `8K`, `65mm`, `masterpiece`, `hyperrealistic`, `Unreal Engine`, `glowing runes`, `flawless skin`, `dramatic`, `cinematic lighting`.
- **I2V on a locked plate writes MOTION ONLY:** `Camera:` one move · `Subject:` one mechanical verb · `Environment:` wind, rain, dust, flame · `Audio:` ambient + speech as `Name says: line` · `Negative:` bare nouns.

## Compile — never hand-write the payload
```bash
python scripts/prompt_compiler.py <shot.json> --model all
```
Refuses: `>1` camera move or `>1` subject verb per clip · moving shot with no parallax · creature shot with no `gesture_id` · `chain_depth > 3` · `duration_s` outside `1–15 s` · any banned token.
Per-model shape: **Omni Flash 1.2** subject → action → setting → camera → lighting → explicit audio (zero fixed scope sentence, zero repeated sensor-suffix boilerplate) · **Veo 3.1** transition only when first+last frames exist · **Nano Banana 3** narrative brief + layer decomposition + hex palette + reference indices · **MiniMax H3** motion only.

**Visual gate before video spend:** build the sequence contact sheet (`storyboard_build`) and inspect the frames visually before submitting video renders.

## Anti-uncanny dialogue
No two consecutive `4.5 s+` frontal chest-up talking portraits. `≥ 50%` of spoken lines on `50mm` OTS, 3/4 profile, hands mid-task, or listener reaction cuts, with `0.3 s` J/L pre-lap. Chain cap `≤ 2–3` `tail_frame` extensions.

**Reference:** [camera_language_library.md](references/camera_language_library.md) · [optical-and-creature-specs.md](references/optical-and-creature-specs.md)
**Next:** `soundstage-post-supervisor`.
