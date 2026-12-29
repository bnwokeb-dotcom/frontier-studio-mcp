---
name: soundstage-post-supervisor
description: Use when fixing dry TTS voiceovers, enrolling or locking character voices, convolving dialogue into a room, adding J/L audio cuts, designing creature foley, arranging score stems, ducking music fatigue, grading, mastering loudness to -14 LUFS, or exporting FCPXML/OTIO. Do not use for story outlining or thumbnail images.
---

# Soundstage & Post-Production Supervisor

Kill the three tells of cheap AI cinema: dry booth TTS over wet architecture, stock predator roars, wall-to-wall -12 dB orchestral.

## Finishing sequence (exact order)
1. **Voice lock** — `character_voice_enroll`: 48 kHz mono 16-bit `voice_sample.wav` + `voice_profile.json` per speaker. TTS text = verbatim transcript only; sustained delivery in `speech_metadata.style`; inline tags `<breath>`, `<sigh>`, `<short pause>`. Never meta-instruct "maintain identical timbre". Creatures: calm baritone or sub-tracheal clicks — no stock roars.
2. **Acoustic match** — `acoustic_match` every spoken stem into the set's impulse (`stone_cavern`, `cathedral_vault`, `snow_forest`, `wooden_cabin`, `concrete_room`) over a `-24 dBFS` room-tone bed (`soundscape_build`).
3. **Score** — `score_arrange_dynamic`: cold open = 35 Hz drone, no melody; 1.0–2.0 s `vacuum_silence` before each major turn or creature contact; duck SFX/score −4 dB under voice.
4. **Cuts, grade, master** — 0.3 s J/L audio pre-lap across picture cuts; `shot_lipsync` for lip movement (not `ffmpeg_mux`); `film_grade` (`kodak_vision3_500t`, `2.39_anamorphic`, subtle grain); `film_assemble` takes `kept -> non-rejected -> any`; master −14 LUFS web / −23 LUFS cinema, ≤ −1.0 dBTP.
5. **QC & handoff** — `qc_vision_audit` (zero black/freeze frames); export V1 + A1–A3 via `film_export_xml` (FCPXML + OTIO + EDL).

## Audio gate (mandatory, before assemble and before upload)
```bash
python scripts/audio_qc.py <stem.wav> [...] --master <final.mp4> --target-lufs -14
```
Stems: E001 missing stream · E002 silent (≤ −75 dB) · E003 not 48 kHz · E004 zero duration · E005 byte-identical duplicate. Master: E010 no audio · E011 > 1.5 LU off target · E012 true peak > −1.0 dBTP. `exit 0` = cleared; never ship past a failed gate.

Red flags: silent or duplicated stems · hard audio cuts on every picture cut · dry TTS over outdoor ambience · no editable timeline backup · master off target.

**Reference:** [audio-mix-and-post-qc.md](references/audio-mix-and-post-qc.md)
**Next:** `youtube-packaging-director`.
