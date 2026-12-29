# frontier-studio-mcp

A headless, law-enforcing AI film production MCP server for Codex, Claude, and remote LLM directors. Every tool enforces plain-file studio continuity, spatial geometry locks, double-entry financial accounting, and real binary media verification (`ffprobe` / `ffmpeg`) — never synthetic placeholders or fake completions.

For complete Codex setup, Chrome Extension pairing, and DaVinci Resolve import instructions, see **[docs/CODEX_DIRECTING_GUIDE.md](docs/CODEX_DIRECTING_GUIDE.md)**.

## Core Architecture

- **Zero-API Google AI Pro Web Bridge (`frontier-flow-bridge`)**: Manifest V3 Chrome extension (`extension/`) + `/bridge/*` queue connecting your genuine logged-in `flow.google` (Nano Banana 2.5 4K sheets/plates) and `aistudio.google.com` speech sessions directly to disk at **$0 API cost**, with manual `asset_image` / `dialogue_import` fallbacks.
- **Vultr Serverless Video Lane (`minimax-h3`)**: Async 4–15s first-frame I2V rendering (`standard` 768p at **$0.09/s** default, **4K `seedvr2-7b-sharp-video`** up to `4608x2016` `21:9` at **$0.18/s**, `turbo` at `$0.06/s`, `ultra` at `$0.30/s`) with automatic `tail_frame.png` chaining and reserve/reconcile/refund ledgering.
- **Real FFmpeg Audio Soundstage & Cutting Room**: `dialogue_import` 48kHz mono PCM normalization, room-impulse `acoustic_match` (`-14 LUFS`), procedural `soundscape_build`, dynamic multi-state `score_arrange_dynamic` (`-23 LUFS`), `shot_lipsync`, `film_grade`, `film_assemble` (`rough_cut.mp4`), `qc_vision_audit`, and multi-track **FCPXML 1.10 / OTIO / EDL** timeline export (`V1 + A1 + A2 + A3` with `file:///` URIs).
- **Headless Dual Transport**: Local `stdio` (with automatic local Chrome Bridge on `:8081`) or remote `SSE/HTTP` (`GET /` JSON discovery, `GET /sse`, `POST /messages`, `/bridge/*`, `/artifacts/*`, `/health`).

## Install

```bash
npm install
npm run build
```

Requires **Node >= 20** and **FFmpeg / FFprobe** on `PATH`.

**Environment** — copy `.env.example` to `.env` and set:

| Variable | Required | Purpose |
| --- | --- | --- |
| `STUDIO_ROOT` | yes | Absolute path to the studio workspace folder (created on demand) |
| `VULTR_INFERENCE_API_KEY` | no | Vultr video lane (`minimax-h3`) — required only for billed video renders |
| `GEMINI_API_KEY` | no | Optional paid Gemini image / Google Cloud TTS lanes (not needed with `frontier-flow-bridge`) |
| `IMAGE_LANE` | no | `gemini` (default) or `generate` — routes every billed image tool (`image_generate`, `character_sheet_build`, `keyframe_build`, `staging_build`, `storyboard_build`) through the ADC-backed Generate API instead of the Gemini API |
| `GENERATE_API_URL` / `GENERATE_API_KEY` | with `IMAGE_LANE=generate` | Base URL + bearer key for the Cloud Run AdLab Generate API (the ADC app). The Generate lane is prompt-only: reference images are refused or auto-fall back to `prompt_only`/bridge before any spend |
| `ELEVENLABS_API_KEY` | no | Optional ElevenLabs vocal synthesis lane |
| `STUDIO_LIVE` | no | `1` = live generation lanes enabled; `0` = registry/bridge/FFmpeg post only |
| `MCP_TRANSPORT` | no | `stdio` (default) or `sse` for remote HTTP/SSE daemon |
| `MCP_HTTP_TOKEN` | yes, for non-loopback `sse` | Bearer token for HTTP routes (minimum 16 characters whenever set); server refuses to start without it off-loopback. Generate: `openssl rand -hex 32` |
| `BRIDGE_PORT` | no | Local Chrome bridge port in `stdio` mode (default `8081`; `disabled` to omit) |

## Tools (72)

### Registry Core & Pre-Flight (12)

| Tool | Description |
| --- | --- |
| `film_create` | Register a film (`film_id`, `title`, `logline`, optional `budget_usd` / `target_runtime_min`); sets it active. |
| `film_set_active` | Point subsequent film-scoped calls at the specified `film_id`. |
| `film_show` | Show the active film: metadata, per-sequence geo locks, and universe links. |
| `asset_register` | Register a `character`/`location`/`prop`/`style` asset; characters require `voice` + `acting` blocks and support `biological_markers`, `parent_dna`, `voice_id`, `voice_provider`. |
| `shot_create` | Create a shot with verbatim `geo_block`, `refs`, `camera` (lens/move/reason/rig/eyeline), `cinematics`, `aspect_ratio`, `continuity`, `chain_from_shot_id`, `audio_block`, `duration_s` (1–30), and 180° axis validation. |
| `shot_update` | Patch a shot (`id` is immutable; geo locks re-verify verbatim; `audio_block` merges per-key; unknown patch keys are refused). |
| `shot_show` | Read the full shot record (status, geo, refs, camera, cinematics, audio, takes). |
| `sequence_lock_geo` | Lock a sequence's spatial `geo_block` verbatim across every shot in the sequence. |
| `budget_set` | Sets or updates the hard budget cap (`budget_usd`) on a film record so pre-flight spend limits stay accurate. |
| `asset_list` | Lists all registered characters, locations, props, and styles in the film with sheet/plate/voice-lock readiness flags. |
| `shot_list` | Lists registered shots in the film (optionally filtered by sequence or status) with continuity chaining and latest QC verdict. |
| `studio_doctor` | Runs a pre-flight production environment diagnostic checking FFmpeg/FFprobe, writable `STUDIO_ROOT`, active credentials, Chrome Bridge status, and active film health. |

### Zero-API Google AI Pro Bridge & Prompt Tools (6)

| Tool | Description |
| --- | --- |
| `flow_prompt_sheet` | Compiles a 4K `#e8e8e8` headless 3-panel character turnaround prompt for `flow.google` (Nano Banana 2.5) with biological markers; optionally queues to `frontier-flow-bridge`. |
| `flow_prompt_plate` | Compiles a 2.39:1 Panavision C-Series motivated-light master location plate prompt with `geo_block.md`; optionally queues to Chrome bridge. |
| `flow_prompt_video` | Compiles a zero-API Veo/Flow video generation prompt from a registered shot (sequence/location `geo_block`, stripped TTS dialogue tags, sheet/plate attach paths); optionally queues to Chrome bridge. |
| `studio_prompt_dialogue` | Compiles a Reddington-cadence `[breath]` / `[pause: 800ms]` vocal script for `aistudio.google.com` (`Charon`, `Fenrir`, `Aoede`, `Puck`, `Kore`); optionally queues to Chrome bridge. |
| `bridge_status` | Reports live `frontier-flow-bridge` extension connectivity, heartbeats, and pending/claimed/completed job counts. |
| `bridge_job_result` | Polls a queued Chrome bridge job (`flow_sheet`, `flow_plate`, `flow_video`, `aistudio_voice`) for saved `output_path`, dimensions/sample-rate, and `artifact_url`. |

### Image, Pre-Vis & Staging Lane (9)

| Tool | Description |
| --- | --- |
| `asset_image` | Zero-API attachment: validates and copies any local/generated PNG into `sheet.png` (characters) or `plate.png` (locations/styles). |
| `image_generate` | Optional billed Gemini Interactions API generation (`gemini-3-pro-image`) with multi-turn `previous_interaction_id`. |
| `character_sheet_build` | Optional billed Gemini 3-panel headless turnaround sheet generation (`sheet.png` + `interaction.md`). |
| `keyframe_build` | Optional billed Gemini motivated-light location plate generation (`plate.png` + `interaction.md`). |
| `staging_build` | Optional billed two-character spatial composition onto a location plate before video generation. |
| `storyboard_packet` | Builds a story-mode storyboard packet for a sequence: requires a dramatic question, assigns beat functions per shot, compiles first/last-frame panel prompts through the render compiler. |
| `storyboard_build` | Optional billed `2x2` / `2x3` / `2x4` sequence storyboard contact sheet generation, optionally sliced into panels. |
| `previz_submit` | Queues a Blender previz render (Colab T4 worker) for a shot over the GCS render queue; zero generation cost. |
| `previz_fetch` | Polls the GCS queue for a previz job; downloads `previz.mp4` + `camera.json` into the film renders dir and probes the video. |

### Video Lane — Vultr MiniMax H3 / Vertex / Omni (6)

| Tool | Description |
| --- | --- |
| `render_shot` | Async I2V render (`minimax-h3`, 4–15s): verifies model catalog, reserves `$0.06/s` (`turbo`), `$0.09/s` (`standard` 768p default), `$0.18/s` (`max`/`2K`/`4K`), or `$0.30/s` (`ultra`), and auto-chains parent `tail_frame.png` when `chain_from_shot_id` or `continuity: 'continuous'` is set. |
| `render_batch` | Bounded-concurrency (`1–12`, default `4`), resumable batch render for a whole film: skips completed takes with living artifacts, adopts in-flight jobs, waits for `continuous` parents' `tail_frame.png`, polls + downloads + QC + reconciles each job through one shared lane instance, retakes QC-rejected takes (`max_retakes`), and stops cleanly on budget exhaustion. |
| `job_status` | Polls Vultr job status + progress + `expires_in_hours`; automatically issues an idempotent `refund` line if a job failed, expired, or was cancelled. |
| `job_download` | Downloads finished MP4, validates stream via `ffprobe`, runs automated FFmpeg signal/motion QC (`auditTake` `>= 8.5` for `kept`), extracts `tail_frame.png`, and reconciles actual `usage.cost`. |
| `repair_shot` | Submits billed child render (`extend` from parent final frame or `restyle` from plate) with `parent_job_id` lineage. |
| `video_import` | Ingests an externally rendered MP4/MOV take (Google Flow Veo, BytePlus Lumina Seedance) at `$0` API cost; validates via `ffprobe` and extracts `tail_frame.png` for chaining. |

### Continuity & Paper-Render Lane (6)

| Tool | Description |
| --- | --- |
| `sequence_state_plan` | Initializes or updates Sequence Project State, enforces Director's Read, validates the Shot Table Paper-Render against Three-Tier Action Hierarchy and Direction Traps. |
| `sequence_take_record` | Records take review (`accept`, `accept_with_deviation`, `repair`, `reject`) with `observed_end_state`, updating canonical continuity and whether the next shot chains via tail frame or re-anchors. |
| `shot_prompt_compile` | Compiles a Lumina / Seedance 2.5 prompt with verbatim `@character` / `@Image` / `@Video` / `@Audio` Transfer & Ignore contracts, checks Direction Traps, and injects Sequence Project State continuity locks. |
| `character_voice_enroll` | Locks a character's permanent Dual-Anchor Vocal Identity (`voice_sample.wav` normalized to 48kHz PCM mono + `voice_profile.json` + optional ElevenLabs clone ID). |
| `shot_table_validate` | Runs Paper-Render continuity linting over a proposed Shot Table (floor plan, 7-cell completeness, Three-Tier Action Hierarchy, Direction Traps, Director Read) before creating shots. |
| `director_desk_stage` | Compiles 3D Director's Desk character marks and camera positions into a cardinal spatial `geo_block` draft and validates 180-degree Line-of-Action side preservation. |

### Audio, Voice & Captions Lane (16)

| Tool | Description |
| --- | --- |
| `dialogue_import` | Zero-API ingestion of `aistudio.google.com` or local captures (`.wav`/`.mp3`/`.ogg`/`.webm`/`.m4a`/`.flac`): verifies non-silent audio via `ffprobe`/`volumedetect` (`> -75 dB`) and normalizes to `-16 LUFS`, `48kHz` 16-bit mono PCM WAV. |
| `dialogue_render` | Optional billed 48kHz WAV vocal synthesis via Google Cloud TTS or ElevenLabs mapped to character `voice_profile.json`. |
| `dialogue_table_read` | Table-reads a sequence: estimates every dialogue line duration, scans lines against the kill list, measures existing stems via `ffprobe`, flags shots whose dialogue overflows their duration. |
| `soundscape_build` | Synthesizes sculpted ambient room-tone & Foley beds via FFmpeg `anoisesrc` filters (or loops `source_audio_path`) into 48kHz stereo WAV. |
| `acoustic_match` | Convolves dialogue stems with physical room filters (`snow_forest`, `stone_cavern`, `wooden_cabin`, `interior_hall`, `open_field`) and normalizes to `-14 LUFS`. |
| `score_arrange_dynamic` | Executes FFmpeg `filter_complex` multi-state stem mixing (`felt_whisper`, `creeping_dread`, `epic_swell`, `vacuum_silence`) with EBU R128 `-23 LUFS` mastering (`score_master.wav`). |
| `music_bridge_dispatch` | Writes tension-state stems under `audio/stems/` (`felt_whisper`, `creeping_dread`, `epic_swell`, `vacuum_silence` skipped) from `theme_melody`: `engine: 'lyria'` synthesizes real 32s instrumental WAVs live over Google ADC (`LyriaMusicLane`, ~`$0.06`/clip, ledgered, requires `STUDIO_LIVE=1`), while `'suno'`/`'udio'` compile prompts and optionally queue bridge jobs. Feed the results to `score_arrange_dynamic`. |
| `voice_enroll_character` | Enrolls a character voice: validates a reference stem, normalizes to 24kHz mono LINEAR16, registers it as an artifact and appends an immutable versioned `voice_lock_id` to the Voice Bible. |
| `voice_list_locks` | Lists the Voice Bible locks of one character (or every enrolled character in the film), marking the active lock. |
| `voice_verify_asset` | Checks that an audio file IS a character reference stem for a voice lock (sha256 + duration; byte identity only). |
| `voice_synthesize_line` | Synthesizes one dialogue line with a character voice lock enforced: refuses without a valid lock, applies the lock provider/voice, bills and ledgers the call, registers the stem carrying the lock id. |
| `audio_package_scene_stems` | Bundles a scene audio package with exact timeline offsets (ms): per-shot dialogue stems, soundscapes, score master, and duck windows for music under dialogue. |
| `dialogue_transcribe` | Word-level transcript of a dialogue stem: forced-aligns a known TTS script offline (WER 0 by construction) or transcribes with Gemini. |
| `captions_build` | Builds word-timed captions from a transcript: SRT plus kinetic ASS (3-word punch phrasing, spring pop, hook card) for Shorts/Reels/TikTok. |
| `captions_verify` | Verifies a transcript against the known TTS text: word error rate with substitution/insertion/deletion counts; passes only at WER 0. |
| `film_caption` | Attaches captions to a cut: writes an SRT sidecar next to the video, or burns the kinetic ASS captions into a new MP4 with FFmpeg. |

### SFX Lane (3)

| Tool | Description |
| --- | --- |
| `sfx_search` | Searches the 320-sound CC0 48kHz Studio SFX Kit and Viral Creator Preset Pack by on-screen moment, category, or viral preset. |
| `sfx_fetch_api` | Generates custom AI sound effects via ElevenLabs Sound Effects API v2 OR searches & downloads real organic SFX via Freesound API v2 / SFX Kit CDN, normalized to 48kHz stereo WAV. |
| `sfx_spot_video` | Spots multiple sound effects onto a video or audio file at exact sync-point timestamps (automatic speech ducking + EBU R128 mastering) via FFmpeg. |

### Cutting Room, Editorial, Visual QC & Publish (12)

| Tool | Description |
| --- | --- |
| `film_export_xml` | Exports multi-track **FCPXML 1.10** (`V1` + `A1` Dialogue + `A2` SFX + `A3` Score), **OpenTimelineIO (`.otio`)**, and **CMX 3600 EDL** with absolute `file:///` media URIs for DaVinci Resolve Studio. |
| `film_assemble` | Probes all shot MP4s via `ffprobe` and executes FFmpeg `filter_complex` concatenation + audio stem mixing (`-af loudnorm=I=-23:TP=-1.0`) to produce verified `rough_cut.mp4`. |
| `film_grade` | Applies Hollywood film stock emulation (`kodak_vision3_500t`, `arri_alexa35_logc4`, `fuji_eterna`, `bleach_bypass`, `tri_x_35mm`), photochemical grain, era styling, and aspect ratio masking via FFmpeg. |
| `shot_lipsync` | Synchronizes and multiplexes 48kHz dialogue WAV stems onto rendered shot MP4s via FFmpeg. |
| `shot_continuity_plan` | Evaluates camera vectors, framing, and 180-degree eyeline axis between shots to advise `CHAIN_TAIL_FRAME` vs `CUT_TO_STAGING_PLATE`. |
| `qc_lint_shot` | Lints a shot contract before generation: rejects conflicting camera moves, speaking shots without character refs, unverified voice locks, stuffed anatomy negatives, and incomplete lighting contracts. |
| `project_get_manifest` | Exports the project manifest as JSON: film meta, assets, shots with resolved takes, clips, audio stems, and capability flags for the lock subsystems. |
| `visual_lock_bible` | Declares (or re-declares) a scene lighting contract as an immutable version: key direction, color temperature, shadow hardness, exposure lock, and forbidden shifts; returns the stable `lighting_hash`. |
| `visual_check_lighting` | Measures a candidate render against a baseline frame (approved keyframe or plate) with FFmpeg `signalstats` and names only the lighting shifts the scene contract forbids. |
| `visual_approve_keyframe` | Approves a still as the shot keyframe under the scene active lighting contract: measures frame statistics, registers it as an artifact, and records `lighting_hash` + sha256. |
| `qc_vision_audit` | Runs automated `ffprobe` + FFmpeg `blackdetect` / `freezedetect` stream integrity verification on rendered MP4s and rough cuts. |
| `film_publish` | Uploads assembled masters, graded clips, or FCPXML/OTIO timelines from `STUDIO_ROOT` to Cloudflare R2 CDN via SigV4 PUT and returns shareable public URLs. |

### Feeder Shorts (2)

| Tool | Description |
| --- | --- |
| `clip_plan_viral` | Scores highlight virality, generates 3 A/B opening hook variants, computes dead-air jump cuts, calculates smooth exponential 9:16 dynamic reframe keyframes, and compiles an FFmpeg Viral Short production plan. |
| `clip_render_viral` | Executes end-to-end 9:16 viral vertical clip rendering via FFmpeg: piecewise-interpolated dynamic subject crop, kinetic word-level ASS subtitle burn-in, automated sync-point trending SFX spotting, EBU R128 `-14 LUFS`. |

## Production Skills (Story → Finished Prompts)

Seven production skills ship under [`.agents/skills/`](.agents/skills/), each with a deterministic zero-dependency Python gate and golden evals in [`skills/evals/`](skills/evals/README.md):

1. `mythic-story-architect` → `retention_scorer.py` (score beat sheet before spend)
2. `creature-character-designer` → `continuity_ledger.py` + `bond_ledger.py`
3. `subtext-screenplay-writer` → `dialogue_scanner.py`
4. `mythic-cinematographer-dp` → `prompt_compiler.py` (per-model payloads: Omni Flash, Veo 3.1, Nano Banana 3, MiniMax H3)
5. `soundstage-post-supervisor` → `audio_qc.py`
6. `youtube-packaging-director` → `title_generator.py`
7. `frontier-mcp-producer` → 7-tier MCP execution sequence + [`mcp-tool-map.md`](.agents/skills/frontier-mcp-producer/references/mcp-tool-map.md)

Skill-trigger matrix: [`.agents/skills/trigger_evals.json`](.agents/skills/trigger_evals.json).

## Directorial MCP Prompts (5)

Connected agents can invoke built-in directorial prompt workflows:

- `director_breakdown`: Screenplay breakdown into cast dossiers, locked geo blocks, and continuous shot lists.
- `cinematographer_shot_designer`: Camera lenses, rigs, 180° eyeline rules, and physical optics design.
- `soundstage_master`: Dialogue ingestion/synthesis, diegetic room-tone beds, convolution, and muxing.
- `commercial_ad_architect`: High-converting 9:16 / 1:1 / 16:9 ad structure with hook pacing and packshot lighting.
- `skit_director_architect`: Multi-shot ensemble skit choreography with continuous tail-frame chaining.

## Run

### Local (`stdio` + Chrome Bridge on `:8081`)

```bash
npm run build
node dist/server.js
```

### Remote (`sse` / HTTP Headless Daemon & Docker)

Bearer-token authentication is built in (`MCP_HTTP_TOKEN`, sent as
`Authorization: Bearer <token>` or `X-Mcp-Token`) and is **fail-closed**: the SSE
server refuses to start on a non-loopback host without a token, unless
`MCP_ALLOW_UNAUTHENTICATED=1` is set explicitly behind a trusted authenticating
proxy. Docker Compose requires `MCP_HTTP_TOKEN` and publishes the service on the
host loopback interface only. CORS is off unless `MCP_CORS_ORIGINS` lists an
origin. Health, discovery, and static pages stay open; the Chrome bridge is
open to loopback callers only and requires the token from remote callers. Do
not expose the service directly to the internet without TLS in front of it.
Behind a same-host reverse proxy, the proxy itself is the loopback caller, so
deny `/bridge/*` at the proxy for public deployments.

```bash
# Set MCP_TRANSPORT=sse in .env (or run container):
export MCP_HTTP_TOKEN="$(openssl rand -hex 32)"
docker compose up -d
```

Without Compose:

```bash
docker run -d --name frontier-studio-mcp \
  -e MCP_TRANSPORT=sse -e HOST=0.0.0.0 -e STUDIO_ROOT=/data/studio \
  -e MCP_HTTP_TOKEN="$(openssl rand -hex 32)" \
  -p 127.0.0.1:3000:3000 -v studio_data:/data/studio \
  frontier-studio-mcp
```

> **Upgrading existing containers:** images default to `HOST=0.0.0.0`, which now
> refuses to start without `MCP_HTTP_TOKEN` — even when the host publish is
> loopback-only. Existing deployments will exit on startup until a token is
> injected. This is deliberate fail-closed behavior, not a crash bug.

Headless HTTP endpoints:
- `GET /`: JSON service discovery (`service: "frontier-studio-mcp"`, `mode: "headless-mcp"`, endpoint catalog)
- `POST|GET|DELETE /mcp`: Streamable HTTP MCP transport (current; session via `Mcp-Session-Id`, capped by `MCP_MAX_STREAMABLE_SESSIONS` default 100, idle-swept after `MCP_STREAMABLE_SESSION_TTL_MIN` default 30)
- `GET /sse`: Server-Sent Events MCP stream (legacy — deprecated, removal planned for v2.0; set `MCP_DISABLE_LEGACY_SSE=1` for streamable-only)
- `POST /messages`: MCP JSON-RPC incoming calls (legacy SSE session endpoint)

SDK dependency reachability (1.32): of the SDK's own dependencies, only `hono`
(via `@hono/node-server`, the `/mcp` transport adapter) and `cross-spawn`
(patched 7.1.2) are loaded by the entrypoints this server uses; `express`,
`jose`, `cors`, and `pkce-challenge` ship inside the SDK package but are not
imported by `server/mcp`, `server/sse`, or `server/streamableHttp`. `npm audit`
is the supply-chain gate: 0 vulnerabilities at time of writing.
- `GET /bridge/status`, `GET /bridge/jobs`, `POST /bridge/jobs`, `GET /bridge/jobs/next`, `POST /bridge/jobs/:id/complete`: `frontier-flow-bridge` extension queue
- `GET /artifacts/*`: Static media streaming with range-seeking (MP4, PNG, WAV)
- `GET /api/films`, `GET /api/export/fcpxml`: Studio metadata & FCPXML download endpoints
- `GET /health`: Liveness probe
- `GET /readyz`: Readiness probe (ffmpeg/ffprobe present, studio root writable, disk above `MCP_MIN_FREE_BYTES` floor; unauthenticated like `/health`, boolean checks only)

See [docs/CODEX_DIRECTING_GUIDE.md](docs/CODEX_DIRECTING_GUIDE.md) for Codex `mcpServers` JSON/TOML snippets, Chrome Extension setup, and DaVinci Resolve FCPXML import steps.

## Batch Rendering & VPS Endpoint

The production server runs on the ToolzHub VPS behind nginx at
`http://104.105.201.108/mcp` (health: `/mcp/health`, artifacts:
`/mcp/artifacts/...`, Streamable HTTP MCP: `/mcp/mcp`). All data routes require
`Authorization: Bearer <MCP_HTTP_TOKEN>`. See
[docs/DEPLOY_VPS_MCP.md](docs/DEPLOY_VPS_MCP.md) for the full URL map.

```bash
# 1. Bounded-concurrency, resumable batch render over the VPS endpoint
#    (MCP_HTTP_TOKEN must be set; never printed)
npm run batch:vps -- --film-id my_film --concurrency 4 --max-retakes 1 --assemble

# 2. Full pipeline: film_create → shot_create → optional render_batch →
#    film_assemble → film_publish → link-lane delivery
npm run pipeline:vps -- --film-id my_film --title "..." --logline "..." \
  --shots shots.json --budget-usd 150 --render --allow-unkept

# 3. GCS lifecycle cleanup for Omni delivery=uri renders (gs://<bucket>/omni/)
npm run gcs:lifecycle -- --bucket toolzhub-studio-omni --age-days 7 --prefix omni/
```

`render_batch` is idempotent across runs: completed takes with living artifacts
are skipped, in-flight provider jobs are adopted and polled, and only missing
shots are submitted. A 30-minute film (~450 × 4s shots) at `concurrency 4` and
~40s per shot completes in roughly 75 minutes of wall time; at Omni 720p
(`$0.07/s`, ~`$0.28` per 4s shot) the provider cost is roughly `$126` — the
batch stops cleanly when the film's `budget_usd` cap is reached.

## Studio Workspace Layout

```
STUDIO_ROOT/
├── studio.json                     # active film pointer
└── films/
    └── <film_id>/
        ├── film.json               # meta + per-sequence geo locks + spentUsd
        ├── assets/
        │   ├── characters/<asset_id>/   descriptor.md · voice.md · acting.md · biological_markers.json · voice_profile.json · sheet.png
        │   ├── locations/<asset_id>/    descriptor.md · geo_block.md · plate.png
        │   ├── props/<asset_id>/        descriptor.md
        │   └── styles/<asset_id>/       descriptor.md · plate.png
        ├── generated/              # staged/generated image assets attached via asset_image
        ├── audio/                  # 48kHz dialogue WAVs, diegetic stems, soundscapes, score_master.wav
        ├── shots/<shot_id>.json    # full shot records
        ├── renders/
        │   ├── rough_cut.mp4       # assembled rough cut MP4
        │   └── <job_id>/           # shot.mp4 · tail_frame.png · shot_synced.mp4 · shot_graded_*.mp4
        ├── timelines/              # <timeline>.fcpxml · <timeline>.otio · <timeline>.edl · concat_manifest.txt
        ├── jobs.json               # async video-lane job handles (status, QC score/verdict, actual cost)
        └── ledger.jsonl            # append-only JSONL money ledger (reserve / reconcile / refund)
```

## M3 Video Lane Pricing & Accounting

| Quality Tier | Rate | 15s Max Take | Notes |
| --- | --- | --- | --- |
| `turbo` | `$0.06 / s` | `$0.90` | Fast draft iteration |
| `standard` *(default)* | **`$0.09 / s`** | **`$1.35`** | 768p Standard (`minimax-h3`) |
| `max` / `2K` / `4K` | **`$0.18 / s`** | **`$2.70`** | 4K `seedvr2-7b-sharp-video` up to `4608x2016` (`21:9`) |
| `ultra` | `$0.30 / s` | `$4.50` | Maximum fidelity tier |

Budget law per job: `ensureBudget` hard stop -> `render_shot` **reserves** estimate (`estimated: true`) -> `job_download` **reconciles** delta to actual `usage.cost` (`note: "reconcile"`) -> `job_status` **refunds** dead jobs idempotently (`note: "refund"`).

## Development

```bash
npm run build         # strict tsc compilation to dist/
npm test              # vitest — full unit, bridge, FFmpeg, and SSE E2E suite (no external network spend)
```

TypeScript is pinned to 5.9.x deliberately: the TS 7 native compiler is a
separate migration with its own risk decision, not a patch bump.

GitHub Actions CI (`.github/workflows/ci.yml`) runs the strict build, the
`npm audit` gate (0 vulnerabilities required, dev deps included —
deliberate), the full test suite, and a Docker build +
`/health`/`/readyz` smoke on every push and pull request. First remote run
(2026-12-21, on the v1.0.0 push): green across the Node 20/22 matrix and
the Docker smoke job.
Runtime logs are structured JSON on stderr (`src/log.ts`) — stdout stays
reserved for stdio JSON-RPC.

Live smokes (`test/live/gemini.live.test.ts` and `test/live/vultr.live.test.ts`) execute real billed API calls only when `STUDIO_LIVE=1` and the corresponding API key are explicitly set; otherwise they self-skip.

## License

MIT.
