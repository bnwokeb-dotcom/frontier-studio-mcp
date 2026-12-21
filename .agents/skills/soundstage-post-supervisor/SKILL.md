---
name: soundstage-post-supervisor
description: Use when enrolling character voices, designing creature audio, building acoustic soundscapes, dynamically mixing score stems, grading, or mastering final MP4/FCPXML/OTIO outputs.
---

# Soundstage & Post-Production Supervisor (Theatrical Standard)

## Overview
Audio carries over 50% of theatrical weight and exposes AI fakery faster than visuals. Eliminate "dry studio-booth TTS voice", stock predator roars, and wall-to-wall `-12dB` trailer-music fatigue by enforcing enrolled `48kHz` vocal anchors, physical room convolution, `0.3s` J/L audio pre-lapping, surgical `vacuum_silence` drops, tactile Foley, `-14 LUFS` web / `-23 LUFS` cinema mastering, photochemical `2.39:1` grading, and multi-track NLE export.

## Iron Laws — No Exceptions
1. **Lock Character Voices BEFORE Render (`character_voice_enroll`):** Enroll a permanent `48kHz` mono PCM `voice_sample.wav` + `voice_profile.json` per speaker (preventing pitch/accent/language drift). **NEVER use stock lion/crocodile roars** for intelligent nonhumans — use calm, measured baritone layered with close-mic tracheal clicks and physical mass weight.
2. **Kill the Dry Booth TTS Tell:** Every vocal stem MUST pass `dialogue_import`/`dialogue_render` + `acoustic_match` (`stone_cavern`, `cathedral_vault`, `snow_forest`, `wooden_cabin`, `concrete_room`) so voices share real architectural reflections with the room tone bed.
3. **J/L Audio Pre-Lap Over Cuts:** Lead picture cuts by `0.3s` (`7–12` frames) of incoming breath, iron scrape, or dialogue so shots flow like real cinema instead of stitched AI clips.
4. **Ban Wall-to-Wall Trailer Score:** Strip continuous orchestra out of Cold Opens (`0:00–0:30`) except low `35Hz` architectural drone. Insert **`1.0–2.0s` `vacuum_silence` drops** immediately before shocking reveals (`score_arrange_dynamic`).
5. **Sync-Point Foley + Spectral Ducking:** Spot discrete tactile impacts (`chain clink`, `wet wool rustle`, `basalt grind`, `wax seal crack`) via `sfx_spot_video` with `-4dB` under-voice ducking (`soundscape_build`).
6. **Truthful Finish & Vision QC:** Align/mux via `shot_lipsync`, grade via `film_grade` (`kodak_vision3_500t`, `2.39_anamorphic`, subtle 35mm grain to break digital plastic sheen), assemble via `film_assemble` (`-14 LUFS` web / `-23 LUFS` cinema, hard `-1.0 dBTP` ceiling), run `qc_vision_audit`, and export editable `V1 + A1–A3` via `film_export_xml` (`FCPXML 1.10` + `OTIO`).

## Red Flags — Hold Export If Caught
| Post Shortcut | Why It Screams "Cheap AI" | Required Fix |
| --- | --- | --- |
| Clean dry TTS pasted over cold visuals | Sounds like a podcast narrator over a screensaver | Convolve via `acoustic_match` + layer room-tone bed (`-24 dBFS`) |
| Hard audio cuts matching every video cut | Exposes 3–5s AI clip boundaries | Apply `0.3s` J/L overlap across picture cuts |
| Constant `-12dB` epic choir under whole film | Kills tension and exhausts ears | `score_arrange_dynamic` with `vacuum_silence` -> `felt_whisper` -> earned `epic_swell` |

**6-LAYER AUDIO MIX & FINISHING RECIPE:** Read [audio-mix-and-post-qc.md](references/audio-mix-and-post-qc.md).