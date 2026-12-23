# Frontier Studio MCP — Complete 72-Tool Map & Pricing Matrix

Server binary: `c:/Users/hp/Documents/PROJECTS/frontier-studio-mcp/dist/server.js`  
Plugin MCP key: `filmmaking-studio_frontier`

## 1. Complete Verified Tool Inventory (72 Tools)

- **Registry Core (12):** `film_create`, `film_set_active`, `film_show`, `asset_register`, `shot_create`, `shot_update`, `shot_show`, `sequence_lock_geo`, `budget_set`, `asset_list`, `shot_list`, `studio_doctor`
- **Zero-API Bridge & Prompts (6):** `flow_prompt_sheet`, `flow_prompt_plate`, `flow_prompt_video`, `studio_prompt_dialogue`, `bridge_status`, `bridge_job_result`
- **Image & Staging (5):** `image_generate`, `character_sheet_build`, `keyframe_build`, `asset_image`, `staging_build`
- **Storyboard (2):** `storyboard_packet`, `storyboard_build`
- **Continuity & Paper-Render (6):** `sequence_state_plan`, `sequence_take_record`, `shot_prompt_compile`, `character_voice_enroll`, `shot_table_validate`, `director_desk_stage`
- **Previz (2):** `previz_submit`, `previz_fetch` (Blender on Colab T4 via GCS -> `reference_video_path`)
- **Video Rendering & Batch (6):** `render_shot`, `render_batch`, `job_status`, `job_download`, `repair_shot`, `video_import`
- **Audio, Voice & Captions (16):** `dialogue_render`, `dialogue_table_read`, `dialogue_import`, `acoustic_match`, `soundscape_build`, `score_arrange_dynamic`, `music_bridge_dispatch`, `voice_enroll_character`, `voice_list_locks`, `voice_verify_asset`, `voice_synthesize_line`, `audio_package_scene_stems`, `dialogue_transcribe`, `captions_build`, `captions_verify`, `film_caption`
- **SFX (3):** `sfx_search`, `sfx_fetch_api`, `sfx_spot_video`
- **Cutting Room, Visual QC & Export (12):** `film_export_xml`, `film_assemble`, `film_grade`, `shot_lipsync`, `shot_continuity_plan`, `qc_lint_shot`, `project_get_manifest`, `visual_lock_bible`, `visual_check_lighting`, `visual_approve_keyframe`, `qc_vision_audit`, `film_publish`
- **Feeder Shorts (2):** `clip_plan_viral`, `clip_render_viral`

## 2. Live Pricing Reference (Verify via `studio_doctor` + `budget_set`)

| Lane / Tier | Cost | Notes |
| --- | --- | --- |
| **Chrome Bridge (`flow.google` / `aistudio`)** | `$0` API | Uses logged-in Google AI Pro UI (`BRIDGE_PORT=8081`) |
| **Local Previs / Import (`asset_image` / `video_import`)** | `$0` | Always works with `STUDIO_LIVE=0` |
| **Nano Banana 3 (Image)** | `$0.0336/1K` · `$0.0504/2K` · `$0.113/4K` | Alpha cutouts, layers, upscaling |
| **Gemini 3 Pro Image (`image_generate` / `character_sheet_build` / `keyframe_build`)** | `$0.134/1K–2K` · `$0.24/4K` | Flat `$0.0336` estimate in the generate lane |
| **Gemini Omni Flash 1.2 (Video)** | `$0.023/s` 360p · **`$0.070/s` 720p** · `$0.104/s` 1080p · `$0.209/s` 4K | Locked default volume lane (`seed`, `<=6` refs, `<=3` previz MP4s) |
| **Veo 3.1 (Vertex Video)** | `$0.25/s` | First/last frame, ingredients, sampleCount |
| **Vultr MiniMax H3 (Video)** | `$0.06/s` turbo · **`$0.09/s` standard (default)** · `$0.18/s` max/2K/4K · `$0.30/s` ultra | Live-proven default backup/volume lane |
| **Google Cloud TTS** | `$0.000016/char` | Stored `voice_...` IDs, `24kHz` resampled to `48kHz` |
| **ElevenLabs TTS** | `~$0.0003/char` | Optional premium voice lane |
| **Gemini 3.8 TTS** | `~$0.00225 / 10s` | Stored `voice_...` IDs, `24kHz` resampled to `48kHz` |

## 3. Switching From Safe Mode (`STUDIO_LIVE=0`) to Paid / Bridge Mode

In `mcp_config.json`, change:
- `"STUDIO_LIVE": "1"` **only** after adding real provider keys to `.env` (never paste keys in `mcp_config.json` or chat!) and approving a realistic film budget.
- `"BRIDGE_PORT": "8081"` if using the unpacked Chrome extension (`frontier-studio-mcp/extension/`) for `$0` Flow & AI Studio captures.
- Or connect directly to a remote VPS host (`MCP_HTTP_TOKEN` over HTTPS; see `docs/DEPLOY_VPS_MCP.md`).
