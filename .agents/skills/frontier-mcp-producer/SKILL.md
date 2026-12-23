---
name: frontier-mcp-producer
description: Use when turning approved film bibles, character dossiers, scripts, shot tables, or packaging plans into real generated assets, renders, mixes, and Resolve exports through frontier-studio-mcp tools. Do not use for initial brainstorming without an approved story/script.
---

# Frontier MCP Producer (Generate Everything From Your Approved Package)

Execute an **approved filmmaking package** end-to-end through `frontier-studio-mcp`'s **72 real tools** (`filmmaking-studio_frontier`) with zero fake completions, zero black sheets, and strict budget truth.

## Pre-Flight Gate ($0 Check First)
1. Call `studio_doctor` first — verify `ffmpeg`, `ffprobe`, active keys/ADC, and `STUDIO_LIVE`.
2. **Never spend before checking:** Keep `STUDIO_LIVE=0` for registry, bridge prompts, script validation, local previs, and assembly. Only run paid video/image renders after the operator confirms budget and `STUDIO_LIVE=1`.
3. Call `film_create(film_id, title, logline, budget_usd)` (real budget sized for runtime — never start a `20-min` film on a `$25` placeholder) and `budget_set` for cap changes.

## Exact 7-Tier Execution Sequence
| Tier | Exact MCP Tools to Call | Hard Gate Before Next Tier |
| --- | --- | --- |
| **1. Bible & Cast** | `asset_register` (`character` w/ `descriptor`, `voice`, `acting`, `biological_markers`, `location` w/ `geo_block`, `prop`, `style`); `asset_list` / `shot_list` to inspect state | Run `continuity_ledger.py` on scene prop/wardrobe math and `bond_ledger.py` on the bond |
| **2. Identity Sheets** | `flow_prompt_sheet` (+ `bridge_job_result`) OR `character_sheet_build` OR `asset_image` | Content-QC pass (`mean luma > 20`, non-uniform, subject present) |
| **3. Location Plates** | `flow_prompt_plate` OR `keyframe_build` + `staging_build` (multi-char) + `storyboard_packet` / `storyboard_build` | Strict staged first frame approved before any I2V render |
| **4. Geo & Shot Table** | `sequence_lock_geo` -> `director_desk_stage` -> `sequence_state_plan` -> `shot_table_validate` -> `shot_create` / `shot_update` -> `shot_show` | `180°` axis clean; `shot_table_validate` `passed: true`; `dialogue_scanner.py` clean |
| **5. Previz & Video** | Optional `previz_submit`/`previz_fetch` (Blender/GCS) -> `shot_prompt_compile` -> `render_shot` (or `render_batch` for a whole film, or `video_import`) -> `job_status` -> `job_download` -> `sequence_take_record` | `ffprobe` verified, `qc_verdict: kept` (`>= 8.5`), ledger reconciled; chain depth `<= 2–3` |
| **6. Audio & Score** | `character_voice_enroll` -> `voice_enroll_character` / `voice_list_locks` -> `studio_prompt_dialogue` -> `voice_synthesize_line` (or `dialogue_import` / `dialogue_render`) -> `dialogue_table_read` -> `voice_verify_asset` -> `acoustic_match` -> `soundscape_build` -> `sfx_search` / `sfx_fetch_api` / `sfx_spot_video` -> `score_arrange_dynamic` -> `audio_package_scene_stems` -> `dialogue_transcribe` -> `captions_build` / `captions_verify` | Non-silent `48kHz` mono stems (`> -75 dB`), room-convolved, zero duplicate placeholders; `audio_qc.py` exit 0 |
| **7. Finish & Publish** | `shot_lipsync` -> `film_grade` -> `visual_lock_bible` / `visual_check_lighting` / `visual_approve_keyframe` -> `film_assemble` -> `qc_lint_shot` -> `qc_vision_audit` -> `film_caption` -> `film_export_xml` -> `project_get_manifest` -> `film_publish` -> `clip_plan_viral` / `clip_render_viral` | `-14 LUFS` web / `-23 LUFS` cinema (`<= -1.0 dBTP`), zero black/freeze frames, `.fcpxml`/`.otio` verified |

## Failure Recovery Law
- `job_status` reports `failed`/`expired`/`cancelled` → reserve is refunded idempotently; adjust prompt/seed (`repair_shot` or new take) — never double-charge.
- `render_shot` refuses missing `plate.png` or mismatched `geo_block` → fix staging/geo first; never bypass store laws.
- `render_batch` is resumable: completed takes with living artifacts are skipped, in-flight jobs adopted, and the loop stops cleanly at the film's `budget_usd` cap.
- Take selection during assembly strictly follows **`kept -> non-rejected -> any`**.

**Reference:** Load [mcp-tool-map.md](references/mcp-tool-map.md) for the complete 72-tool catalog, pricing matrix, and `STUDIO_LIVE` / Chrome Bridge activation notes.
