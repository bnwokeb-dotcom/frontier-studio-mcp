# Changelog

All notable changes to frontier-studio-mcp are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Production skill chain v3 under `.agents/skills/`: seven skills covering
  story → creature/character → script → camera/prompts → audio/post →
  YouTube packaging → MCP production (`mythic-story-architect`,
  `creature-character-designer`, `subtext-screenplay-writer`,
  `mythic-cinematographer-dp`, `soundstage-post-supervisor`,
  `youtube-packaging-director`, `frontier-mcp-producer`), each with a
  deterministic zero-dependency Python gate: `retention_scorer.py`,
  `continuity_ledger.py`, `bond_ledger.py`, `dialogue_scanner.py`,
  `prompt_compiler.py`, `audio_qc.py`, `title_generator.py`.
- Golden eval definitions for the two new skills
  (`skills/evals/creature-character-designer/`,
  `skills/evals/frontier-mcp-producer/`) and the 20-prompt trigger matrix
  `.agents/skills/trigger_evals.json`.
- `test/skills-scripts.test.ts`: executes every Python gate against fixtures
  (pass and fail paths, exit codes) and validates `trigger_evals.json`.

### Changed

- `youtube-thumbnail-packaging-director` replaced by
  `youtube-packaging-director` (title generator, 27-check thumbnail gate,
  feeder funnel).
- `frontier-mcp-producer` tool map corrected to the complete **72-tool**
  inventory with per-lane pricing (Nano Banana 3 1K/2K/4K, Gemini image,
  Omni Flash 360p–4K, Veo 3.1, Vultr tiers, TTS lanes).
- `README.md` tool reference expanded from 45 to all 72 tools across 9 lanes,
  plus a Production Skills section.
- `skills/evals/README.md` updated to seven skills and honest run status.

### Fixed

- `IMAGE_LANE=generate` now routes **every** billed image tool
  (`image_generate`, `character_sheet_build`, `keyframe_build`,
  `staging_build`, `storyboard_build`) through the ADC-backed Generate API
  lane instead of silently calling the Gemini API lane. Ledger lines carry
  the lane's own name (`generate` / `gemini`) and `studio_doctor` reports
  `image_lane`, `image_lane_ready`, `generate_api`, and `google_adc`.
  Capability truth is enforced before any spend: the Generate lane is
  prompt-only, so reference images are refused (explicit `mode: "gemini"`) or
  auto-fall back to `prompt_only`/bridge, and unsupported sizes/aspects are
  rejected.
- Broken eval link in `subtext-screenplay-writer/SKILL.md`.
- `bond_ledger.py` AFFECTION_PATTERNS mojibake entry and stale
  `VIRAL_ENGINE.md` docstring references in `bond_ledger.py` /
  `retention_scorer.py`.

## [1.2.0] - 2026-12-23

### Added

- `render_batch` bounded-concurrency resumable batch render loop, Streamable
  HTTP MCP client, VPS batch/pipeline CLIs, and GCS lifecycle tooling.

## [1.1.0] - 2026-12-21

### Added

- `scripts/studio-backup.mjs`: SHA-256-manifest snapshot/verify/restore for a
  `STUDIO_ROOT` tree (tamper-evident backups for the single-node store).
- Deterministic eval harness for the five directing skills
  (`skills/evals/*/evals.json` + `scripts/skills-eval.mjs`): with-skill vs
  baseline grading. Definitions and grader shipped; live runs pending.

### Removed

- Speculative islands archived (check-13 Tier 3): `src/saas` (fictional
  model/tool catalog), `src/ugc`, `src/narrative`, `src/harness` and their
  tests, plus the demo-only `/api/toolkits` route. Recoverable from git
  history at `82403a7`.
- `clones/` evicted from the repo (547 files / 25 MB of vendored third-party
  trees the server never loads; npm packs were already trimmed by the
  `files` allowlist). Gitignored runtime caches under `clones/` (e.g.
  `sfx-kit`) are unaffected on disk. History preserves everything.

### Fixed

- `/artifacts` and `/api/sfx/wav` now honor single-range `Range` requests
  (206 with `Content-Range`, 416 when unsatisfiable) — video seeking works
  instead of always downloading the full file. The README's range-seeking
  claim is now true.

## [1.0.0] - 2026-12-21

First production release. Three hardening sprints on top of the 71-tool
film-production MCP surface (registry, image/video lanes, FFmpeg soundstage,
editorial/QC, Chrome bridge).

### Security

- Fail-closed HTTP auth: non-loopback SSE/streamable binds refuse to start
  without `MCP_HTTP_TOKEN` (minimum 16 chars, timing-safe comparison);
  `MCP_ALLOW_UNAUTHENTICATED=1` is the explicit proxy opt-out.
- CORS off by default (`MCP_CORS_ORIGINS` allowlist, no wildcard unless set);
  body-size limit and per-IP rate limits (renders stricter) on all routes.
- Bridge forgery guards: JSON-content-type requirement on bridge POSTs and
  `X-Bridge-Client` header on the state-changing job claim, on both the
  HTTP-mounted and standalone stdio bridge listeners. The bundled extension
  sends both; older extension builds must be reloaded.
- `/api/shots` no longer writes raw files: creates/updates route through the
  same store validators as the MCP tools (whitelist patch, per-key audio
  merge, geo-lock and ref checks, asserted ids).
- DNS-rebinding brake: tokenless binds reject non-loopback Host headers on `/mcp`.

### Added

- Streamable HTTP MCP transport at `POST|GET|DELETE /mcp` with bounded
  sessions (`MCP_MAX_STREAMABLE_SESSIONS`, idle TTL sweep). Legacy
  `/sse` + `/messages` retained through 1.0 (removal planned for v2.0), deprecation-logged;
  `MCP_DISABLE_LEGACY_SSE=1` disables it.
- `GET /readyz` readiness probe (ffmpeg, ffprobe, writable studio root, disk).
- Structured JSON logging to stderr with secret redaction (`src/log.ts`);
  boot, auth-rejection, rate-limit, session, and bridge events.
- GitHub Actions CI: build, dependency-audit gate, full test suite, Docker
  build + health/readiness smoke. First remote run green 2026-12-21
  (Node 20/22 matrix + Docker smoke) on the v1.0.0 push.
- `noUnusedLocals`/`noUnusedParameters` compiler gates.

### Changed

- Dependencies: MCP SDK 1.12 → 1.32.3, zod 3 → 4.6.7, vitest 2 → 5.1.2,
  TypeScript 5.6 → 5.9.3 (TS 7 native deferred as its own migration).
  `npm audit` reports 0 vulnerabilities (production and dev).
- Docker deployments require `MCP_HTTP_TOKEN` (>= 16 chars); images default
  to `HOST=0.0.0.0` and refuse to start unauthenticated off-loopback.

### Fixed

- Lighting measurement truncation and scene-id boundary escape (check-8);
  corrupt shot files surfacing loudly instead of being overwritten;
  wrong-typed boundary values persisting into typed shot records.
