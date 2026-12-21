# Sim MCP readiness audit (2026-12-21)

Against the "Quality Lock, Voice Consistency, Lighting & Audio" upgrade spec.
Verdict: **NOT READY.** Auth and the job/QC skeleton exist; the locks, the
contract linter, idempotency and the manifest do not.

## Met today (evidence)

| Spec item | Status | Evidence |
|---|---|---|
| ADC auth | partial | Vertex ADC path in `src/qa/auth.ts` + `src/lanes/adc.js`; but the studio also accepts `GEMINI_API_KEY` first. Spec says ADC only. |
| Asset-first determinism | partial | `asset_register` stores descriptors/markers; artifacts get paths, not a registry record with `sha256` + `metadata_uri`. |
| Voice enrollment | partial | `character_voice_enroll` (`src/continuity/intelligence.ts:518`) writes `voice_sample.wav` + `voice_profile.json`, optional ElevenLabs clone. No `voice_lock_id`, no version, no synthesis-time lock enforcement. |
| Ambience | partial | `soundscape_build` synthesizes a per-shot bed; no reusable location `ambience_id`, no loop metadata, no stem package with EDL offsets. |
| Async jobs | yes | `render_shot` -> `job_status` / `job_download` with `jobs.json`. |
| QC critic | yes | `qc_vision_audit` + critic v2 + calibration (this repo). |
| Structured errors | partial | `StudioError` carries `code`, `message`, `next` (`src/errors.ts`); no `retryable`, `stage`, `details`, `correlation_id`. |

## Not implemented (no matches in `src/`)

- `voice_lock_id` / versioned Voice Bible / synthesis-time lock verification (`voice_lock_verified`).
- `lighting_contract` (`key_direction`, `color_temp_k`, `shadow_hardness`, `exposure_lock`, `forbidden_shifts`), `lighting_hash`, drift check.
- `visual_generate_keyframe` / `visual_render_shot` as keyframe-gated tools (the underlying NB3 and Omni lanes exist).
- Capability-gated `exclusions` allowlist (no `exclusions` concept anywhere; `negative_prompt` exists only on the bridge/flow prompt paths).
- `qc_lint_shot` shot-contract linter.
- `idempotency_key` on any tool.
- `project_get_manifest`.
- `SIM_MCP_HANDOFF.md`.

## Conflicts to settle before building

1. **ADC-only vs API key.** The spec forbids raw API keys; this repo's critic
   prefers `GEMINI_API_KEY` and falls back to ADC. Keep both (the key never
   enters a prompt or a log URL) or drop the key path.
2. **Nano Banana 3 / OmniFlash naming.** The repo has the image lane and the
   Omni video lane under its own names; the spec's `visual_*` tools would wrap
   them, not replace them.
3. **Voice provider.** The existing enrollment can clone via ElevenLabs; the
   spec says "latest Google TTS / voice-replication path via ADC". Decide one.

## Proposed build order (each slice shippable and tested)

1. **Deterministic contract layer (zero spend):** `qc_lint_shot` +
   `project_get_manifest` + the exclusions allowlist helper. Pure functions,
   no model calls, immediately useful to Sim MCP.
2. **Structured errors + idempotency:** extend `StudioError` with
   `retryable/stage/details/correlation_id`; add `idempotency_key` to the
   generation tools, keyed in the artifact registry.
3. **Artifact registry:** canonical `asset_id/uri/sha256/duration_ms/metadata_uri`
   for every produced file.
4. **Voice Bible + lock enforcement.**
5. **Lighting Bible + keyframe-gated render.**
6. **Stem pipeline + scene audio package.**
7. **`SIM_MCP_HANDOFF.md`** with tool names, required fields and failure codes.

## Built since the audit (same day)

| Item | Status | Where |
|---|---|---|
| Shot-contract linter | done | `qc_lint_shot`, `src/qa/shot_contract.ts` (exclusions allowlist, no anatomy negatives) |
| Project manifest | done | `project_get_manifest` (capability map included) |
| Structured errors | done | `StudioError` now carries `code, message, next_action, retryable, stage, details, correlation_id` |
| Idempotency | done for `render_shot` | `src/store/idempotency.ts`, `.idempotency/<sha256(tool:key)>.json` |
| Artifact registry | done | `src/store/artifacts.ts` (`asset_id, uri, sha256, bytes, duration_ms, metadata_uri`), wired into `job_download` + `video_import` |
| Voice Bible + locks | done (enrollment/verification) | `voice_enroll_character`, `voice_list_locks`, `voice_verify_asset`, `src/store/voice_bible.ts`; `qc_lint_shot` reads the active lock |

Still open: synthesis-time voice-lock enforcement (`voice_synthesize_line`),
lighting contract storage + keyframe gate, stem packaging, and idempotency on
the other generation tools.
