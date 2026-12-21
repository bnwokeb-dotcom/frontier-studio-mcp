# SIM_MCP_HANDOFF.md

How Sim (sim.ai) drives Frontier Studio MCP from story to final rendered prompts.
Sim is the **production brain** — taste, story, shot design, grading, retakes.
The MCP is the **studio floor** — it renders, measures, bills, and refuses.

The contract: Sim never asserts a render happened; it reads the MCP's verdict.
The MCP never decides if a shot is *good storytelling*; it only judges *what it
can see* (signal defects, VLM dimensions) and reports it.

---

## 1. The production loop

Each stage lists what Sim decides, the exact MCP call, the fields that matter,
and the grade rule. Tool names are exact (63 tools today).

### Stage 0 — Open the project
- Sim decides: film id, title, logline, budget.
- Calls: `film_create { film_id, title, logline, budget_usd }` →
  `budget_set { film_id, budget_usd }` → `studio_doctor {}`.
- Grade: `studio_doctor` must report FFmpeg/FFprobe available and the studio
  root writable. `spent_usd` comes from `film_show`/`project_get_manifest`,
  never from Sim's own accounting.

### Stage 1 — Story to structure
- Sim decides: acts, sequences, beats, cast, locations.
- Calls: `sequence_state_plan { film_id, sequence, ... }` for the sequence map,
  `asset_register { kind, asset_id, descriptor, ... }` for every recurring
  character/location/prop, `shot_create { id, sequence, action, geo_block,
  refs[], camera{}, duration_s }` per shot, then `sequence_lock_geo`.
- Required: every shot has ≥1 ref (the location). Characters need `voice` and
  `acting` at registration (completeness law).
- Grade: shots are one action each; refs anchor every shot; no shot exists
  without a location ref.

### Stage 2 — Shot table validation
- Calls: `shot_table_validate { film_id }`, `shot_list { film_id }`,
  `shot_show { shot_id }`.
- Grade: validation errors must be zero before any image work. `shot_list`'s
  `latest_qc_verdict` is the resolver's verdict, not the raw take row.

### Stage 3 — Reference assets (the look)
- Calls: `character_sheet_build` / `asset_image` (sheets), `flow_prompt_sheet`,
  `flow_prompt_plate`, `staging_build` (staged composite), `keyframe_build`.
- Grade: a sheet exists per speaking character (`asset_list` →
  `has_sheet: true`); a staged plate exists per shot that has blocking.
  Image assets are judged by `assessImageContent` (the MCP refuses a black
  sheet).

### Stage 4 — Compile the prompt (before spending)
- Calls: `shot_prompt_compile { shot_id }` → `flow_prompt_video { shot_id }`.
- Grade: the compiled prompt names one camera move, the action beat, the
  dialogue lines, and the exclusions the adapter supports.

### Stage 5 — Preflight lint (the contract gate)
- Calls: `qc_lint_shot { film_id, shot_id, exclusions?, negative_prompt?,
  lighting_contract? }`.
- Returns: `{ ok, errors[], warnings[], normalized_contract }`.
- Grade rule: **never render when `ok` is false.** Patch the shot from
  `errors[]` and re-lint. `warnings[]` are advisory (e.g.
  `multiple_actions_in_one_shot`).
- Known error tags: `conflicting_camera_moves`,
  `missing_character_refs_on_speaking_shot`, `voice_lock_missing`,
  `voice_lock_unverified`, `voice_lock_mismatch`, `negative_prompt_stuffed`,
  `lighting_contract_incomplete`.

### Stage 6 — Render and read the verdict
- Calls: `render_shot { shot_id, quality?, aspect_ratio? }` → `{ job_id }` →
  `job_status { job_id }` (poll) → `job_download { job_id }`.
- `job_download` returns: `qc_verdict` (`kept | rejected | needs_review`),
  `qc_score` (number or null), `qc_method` (`signal | signal+vlm`),
  `qc_issues[]`, `width/height/fps/duration_s`, `actual_cost_usd`.
- It also writes the take into `shots/*.json takes[]` and `jobs.json`.

### Stage 7 — Grade and retake (the critic loop)
- `kept` → accept the take.
- `rejected` → read `qc_issues[]`, fix the named dimension (identity, wardrobe,
  framing, action, motion, end state), then `repair_shot` or a fresh
  `render_shot` with a new seed. Auto-retake policy: max 2, then stop.
- `needs_review` → no VLM verdict (no credentials, or VLM failure) or the
  signal gate deferred. **Sim must not treat it as kept.** Either supply
  critic credentials and re-download, or send it to a human/Sim-side grader
  with the frames in `sampleFramePaths`.
- Grade rule: a shot is done only when its **selected take** is `kept`.
  `film_assemble` enforces this.

### Stage 8 — Audio
- Calls: `studio_prompt_dialogue` → `dialogue_render` (TTS) or
  `dialogue_import` (external capture) → `acoustic_match` → `soundscape_build`
  → `score_arrange_dynamic` / `music_bridge_dispatch`; SFX via `sfx_search`,
  `sfx_fetch_api`, `sfx_spot_video`.
- Grade: every dialogue line has a 48 kHz mono stem; no stem is silent
  (`volumedetect` peak > -75 dB).

### Stage 9 — Captions (the ear)
- Calls: `dialogue_transcribe { shot_id }` → `captions_verify { reference,
  transcript_path }` → `captions_build` → `film_caption { video_path, mode }`.
- `dialogue_transcribe` engines: `align` (forced alignment against the known
  TTS script; WER 0 by construction) and `gemini` (open transcription; billed
  and ledgered).
- Grade rule: `captions_verify.passed` must be true (WER 0) before burning.
  If `speech_detected` is false, the MCP persists no transcript — do not
  caption from a fallback.

### Stage 10 — Assemble
- Calls: `film_assemble { film_id, apply: true }` → `film_export_xml`.
- The seal refuses shots without a kept take and lists them. `allow_unkept:
  true` is an explicit override, recorded in `timelines/assemble_overrides.jsonl`
  — Sim should never set it for a deliverable cut.
- Grade: `executed: true`, the rough cut decodes, and `unkept_shots` is empty.

### Stage 11 — Publish and evidence
- Calls: `film_publish`, then `project_get_manifest { film_id }`.
- The manifest is the grader's input: film meta, assets, shots with resolved
  takes, clips, audio stems, timelines, rough cut, and a `capabilities` map.

---

## 2. Failure codes Sim grades against

MCP tool errors carry a `code` (domain) and a `NEXT:` remediation line:

| Code | Meaning | Sim action |
|---|---|---|
| `AUTH` | Missing/invalid credentials | Stop; fix ADC/keys; never retry blindly |
| `BUDGET` | Budget cap would be exceeded | Stop; raise budget or pick cheaper takes |
| `VALIDATION` | Bad input, or a state the tool refuses (e.g. cut seal, lint errors) | Patch input/contract and re-submit |
| `LANE_DOWN` | Provider unavailable | Retry later with backoff |
| `JOB_FAILED` | Render job failed upstream | Read the error, repair the prompt, new job |
| `NOT_FOUND` | Unknown film/shot/job/asset | Fix the id or create the entity |

Schema violations arrive as MCP `-32602` (invalid params) before the tool runs.

---

## 3. What Sim should never do

- Never accept a take because the file exists. The verdict is the truth.
- Never retry a render without a changed contract or seed (wasted spend).
- Never send a `negative_prompt` paragraph with anatomy/quality stuffing: the
  linter rejects it and the normalized contract drops negatives entirely. Use
  `exclusions` (output surfaces only: subtitles, watermarks, borders, logos).
- Never override the cut seal for a deliverable.
- Never treat `needs_review` as a soft pass.
- Never compute spend itself: read `film.json spentUsd` or the ledger.

---

## 4. Capability status (honest, 2026-12-21)

Implemented and enforced today: the honest signal gate, the calibrated VLM
critic, the cut seal, the takes resolver, captions, `qc_lint_shot`, and
`project_get_manifest`.

Not yet implemented (the manifest's `capabilities` map says so explicitly):
`voice_lock` (enrollment exists, versioned lock enforcement does not),
`lighting_contract` (the linter validates one if supplied, no Bible store or
`lighting_hash`), `keyframe_gate`, `stem_package`, and `idempotency`. Until they
land, Sim must carry those invariants itself (voice ids, lighting values,
retry keys) in its own state.

---

## 5. How to do this best

1. **Contract-first, always.** Every prompt Sim sends to the MCP is a contract:
   action, one camera move, refs, dialogue with a voice identity, exclusions.
   Lint it before it costs money.
2. **The MCP owns evidence; Sim owns taste.** Sim decides *what* to make; the
   MCP decides *what happened*. Never let Sim's confidence override a verdict.
3. **One loop per shot.** Render → verdict → named defect → targeted repair.
   The critic names dimensions; fix those, not the whole prompt.
4. **Keep the manifest as the single state read.** Any Sim step that needs to
   know the project should read `project_get_manifest`, not memory.
5. **Retakes are budgeted.** Max 2 per shot, seeded, then escalate to a human
   or cut the shot from the sequence.
6. **Grade the process, not just the output.** A good Sim run has: zero renders
   with a failing lint, zero `allow_unkept` cuts, zero retries without a change,
   and a final manifest whose every selected take is `kept`.
