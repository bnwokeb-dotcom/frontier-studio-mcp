---
name: frontier-mcp-producer
description: Use when turning approved film bibles, character dossiers, scripts, shot tables, or packaging plans into real generated assets, renders, mixes, and Resolve exports through frontier-studio-mcp tools. Do not use for initial brainstorming without an approved story/script.
---

# Frontier MCP Producer

Execute an approved package through `frontier-studio-mcp` (**v1.2.0**, `render_batch`-enabled) — zero fake completions, zero black sheets, budget truth. Never use or re-enable stale `v0.1.0` services (`frontier-studio-v2`).

## Pre-flight ($0)
1. `studio_doctor` — verify `ffmpeg`, `ffprobe`, active keys/ADC, `image_lane`, `video_lane`, and `STUDIO_LIVE`.
2. `STUDIO_LIVE=0` for registry, bridge prompts, script validation, previs, assembly. Paid renders only after explicit budget approval.
3. `film_create(film_id, title, logline, budget_usd)` sized for a `17–22 min` film — never a `$25` placeholder. `budget_set` for cap changes.

## Identity & Batch Laws (Critical)
- **Identity Carrier Law:** `IMAGE_LANE=generate` has `refImages: false` (it ignores character sheets). To prevent `identity_drift`, call `render_batch(..., use_identity_refs: true)` on unchained Omni shots (auto-attaches approved `sheet.png` + `plate.png` in `reference_to_video` mode, up to 6 refs / 2 characters), while chained shots stay on `tail_frame.png`.
- **Visual Storyboard Gate:** Run `storyboard_build` and inspect the contact sheet before buying video renders. Never buy blind retakes from text-only VLM scores.
- **Batch Render Law:** For multi-shot renders, call `render_batch(..., submit_only: true, concurrency: 6, use_identity_refs: true)` (parallel submit) and poll `job_status` / `job_download` — never block a single MCP request polling 16+ shots until client timeout.

## The 7 tiers
| Tier | Tools | Gate before next tier |
|---|---|---|
| 1 Bible & cast | `asset_register` (character: descriptor, voice, acting, biological_markers; location: geo_block; prop; style) | `continuity_ledger.py` + `bond_ledger.py` pass |
| 2 Identity sheets | `flow_prompt_sheet` / `character_sheet_build` / `asset_image` | QC: mean luma > 20, non-uniform, subject present |
| 3 Location & storyboard | `flow_prompt_plate` / `keyframe_build` + `staging_build` + `storyboard_packet` + `storyboard_build` | Contact sheet visually inspected & approved |
| 4 Geo & shot table | `sequence_lock_geo` → `director_desk_stage` → `sequence_state_plan` → `shot_table_validate` → `shot_create` (with `camera_preset` / `chain_from_shot_id`) | 180° clean; `shot_table_validate` passed; `dialogue_scanner.py` clean |
| 5 Previz & video | `shot_prompt_compile` → `render_batch(submit_only: true)` / `render_shot` → `job_status` → `job_download` → `sequence_take_record` | ffprobe ok; `qc_verdict: kept` (≥ 8.5); chain depth ≤ 2–3 |
| 6 Audio & score | `character_voice_enroll` → `voice_synthesize_line` → `acoustic_match` → `soundscape_build` → `score_arrange_dynamic` → `audio_package_scene_stems` → `captions_build` | 48 kHz mono, > −75 dB, convolved; `audio_qc.py` exit 0 |
| 7 Finish & publish | `shot_lipsync` → `film_grade` → `film_assemble` → `qc_vision_audit` → `film_export_xml` → `film_publish` → `clip_plan_viral` | −14 LUFS, ≤ −1.0 dBTP, zero black/freeze, timeline exported; publish only after `PUBLISH OK` |

## Failure law
`job_status` failed/expired → reserve refunded; adjust prompt/seed, never double-charge. Missing `plate.png` or mismatched `geo_block` → fix staging first. `render_batch` is resumable and stops at the budget cap. Assembly takes strictly `kept -> non-rejected -> any`.

**Reference:** [mcp-tool-map.md](references/mcp-tool-map.md) (72 tools, pricing, `STUDIO_LIVE`, Chrome Bridge).
