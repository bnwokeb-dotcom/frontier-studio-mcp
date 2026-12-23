---
name: soundstage-post-supervisor
description: Use when fixing dry TTS voiceovers, enrolling or locking character voices, convolving dialogue into a room, adding J/L audio cuts, designing creature foley, arranging score stems, ducking music fatigue, grading, mastering loudness to -14 LUFS, or exporting FCPXML/OTIO. Do not use for story outlining or thumbnail images.
---

# Soundstage & Post-Production Supervisor

Eliminate the **three fastest audio tells of cheap AI cinema**: dry studio-booth TTS pasted over wet architecture, stock lion/crocodile roars, and wall-to-wall `-12dB` orchestral walls.

## Required Finishing Sequence (Exact Order)
1. **Voice Identity Lock (`character_voice_enroll`):**
   - Enroll a permanent `48kHz` mono 16-bit `voice_sample.wav` + `voice_profile.json` per speaker (consent-gated for real voices; synthetic origin noted for fictional).
   - **Gemini 3.8 TTS hygiene:** Spoken text = verbatim transcript ONLY. Sustained delivery goes in `speech_metadata.style`; momentary cues use inline angle tags (`<breath>`, `<sigh>`, `<short pause>`). **Never** meta-instruct `"maintain identical timbre"` (causes drift).
   - **Intelligent creatures:** Calm, measured baritone or close-mic sub-tracheal clicks — **never stock predator roars**.
2. **Acoustic Space Matching (`acoustic_match`):**
   - Convolve every spoken stem into the set's real impulse (`stone_cavern`, `cathedral_vault`, `snow_forest`, `wooden_cabin`, `concrete_room`) so voices share reflections with the `-24 dBFS` room-tone bed (`soundscape_build`).
3. **Dynamic Score & `vacuum_silence` (`score_arrange_dynamic`):**
   - Cold Open (`0:00–0:24`): low `35Hz` architectural drone only — zero orchestral melody.
   - Pre-Reveal: hard **`1.0–2.0s` `vacuum_silence` drop** immediately before major turns or creature contact.
   - Duck SFX/score `-4dB` under active voiceover.
4. **Cuts, Grade & Mastering:**
   - Lead picture cuts by **`0.3s` (`7–12` frames) J/L audio pre-lap** so `3–5s` AI clips stitch seamlessly.
   - Mux/sync via `shot_lipsync` (be honest: `ffmpeg_mux` is stem mux, not generative lip movement).
   - Grade via `film_grade` (`kodak_vision3_500t`, `2.39_anamorphic`, `subtle` 35mm grain to break digital plastic sheen).
   - Assemble via `film_assemble` taking **`kept -> non-rejected -> any`** takes; master to **`-14 LUFS` web / `-23 LUFS` cinema, `-1.0 dBTP` true-peak ceiling**.
5. **QC & NLE Handoff:** Verify zero black/freeze tears + audio peak compliance via `qc_vision_audit`, then export editable `V1 + A1–A3` tracks via `film_export_xml` (`FCPXML 1.10` + `OTIO` + `EDL`).

## Deterministic Audio Gate (Mandatory — Before Any Upload)

Prose cannot catch a silent placeholder stem. A script can. Run this before `film_assemble` and again before upload:

```bash
python scripts/audio_qc.py <stem.wav> [<stem2.wav> ...] --master <final.mp4> --target-lufs -14
```

**Per-stem checks:**

| Code | Catches | Why it matters |
| --- | --- | --- |
| `E001` | Missing or unreadable audio stream | A stem that does not exist is a silent hole in the mix |
| `E002` | Silent stem (max volume `<= -75 dB`) | The classic AI placeholder: a WAV file with nothing in it |
| `E003` | Wrong sample rate (not `48kHz`) | Resampling drift and lip-sync slip |
| `E004` | Zero or near-zero duration | Truncated render |
| `E005` | Byte-identical duplicate of another stem | Copy-pasted placeholder across shots — the tell viewers hear as "the same sound twice" |

**Master checks (with `--master`):**

| Code | Catches |
| --- | --- |
| `E010` | Master missing or has no readable audio |
| `E011` | Integrated loudness more than `1.5 LU` off target |
| `E012` | True peak above `-1.0 dBTP` |

`exit 0` = cleared for upload. `exit 1` = fix the listed stems; never ship past a failed gate.

## Red Flags — Hold Upload If Caught
- Any WAV stem silent (`<= -75 dB`) or byte-duplicated placeholder across shots
- Hard audio cuts synchronized strictly to every video cut (no J/L overlap)
- Unconvolved dry TTS voice sitting on top of outdoor/vault ambience
- Flattened MP4 with no `.fcpxml`/`.otio` editable timeline backup
- Master off target by more than `1.5 LU`, or peaking above `-1.0 dBTP`

**Reference:** Load [audio-mix-and-post-qc.md](references/audio-mix-and-post-qc.md) for the 6-layer bus hierarchy and finishing order.
