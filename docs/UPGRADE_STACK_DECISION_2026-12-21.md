# Upgrade stack decision — Rust? C++? Where the quality actually comes from

Date: 2026-12-21. Companion to `docs/QUALITY_UPGRADE_PLAN_2026-12-21.md`.

## Verdict

Do not port the studio to Rust or C++. The upgrade is measurement — golden
corpus, schema-bound VLM judge, forced-alignment captions, calibration gates —
and all of it lives in the existing TypeScript control plane. Native code stays
where it already is (FFmpeg, C) and where a mature C/C++ engine does the job
better than we would write it (ASR).

Language choice does not move a VLM score or a WER number. The measurement
loop does.

## What was checked (this session)

| Fact | Evidence |
|---|---|
| Stack is TypeScript / Node ≥ 20; runtime deps are only `@modelcontextprotocol/sdk` + `zod` | `package.json` |
| No native sources in the repo (`.rs`, `.cpp`, `.c`, `.h`, `.wasm`) | recursive scan → empty |
| FFmpeg/FFprobe already do the signal work; installed in the image | `Dockerfile` `apk add ffmpeg`; local build N-128406 |
| Filters present locally: `blackdetect`, `freezedetect`, `signalstats`, `ssim`, `psnr`, `silencedetect`, `scdet` | `ffmpeg -filters` |
| No `whisper` filter in the FFmpeg build | `ffmpeg -filters` → 0 matches |
| No ASR anywhere in `src/` | grep `whisper|transcribe|asr` → none |
| `TimedWord` has consumers (`clipping/pipeline.ts`, `motion/spring_compositor.ts`) and no producer | grep |
| Table-read estimates dialogue by word count (2.5 wps) and measures stem duration via ffprobe — no word positions | `src/dialogue/table_read.ts` |
| Surface to preserve | 57 tools, 483 passed / 2 skipped, ledger + store formats, one container |

## Language split — rule, not taste

| Workload | Where it runs | Language | Why |
|---|---|---|---|
| Tools, compiler, continuity, ledger, prompts, MCP protocol | Node | TypeScript (unchanged) | 57 tools + 485 tests already here. Rewrite buys zero accuracy. |
| Decode, luma, black, freeze, scene cut, SSIM/PSNR vs plate, silence, frame extraction/resize | FFmpeg subprocess | C (existing binary) | Already installed and verified. Write filtergraphs, not code. |
| VLM judge | HTTP → Gemini with `responseSchema` | TypeScript | Language is irrelevant to model judgment. Rubric, frames, refs, model choice and calibration decide the score. |
| ASR / word alignment | Sidecar or API | Vendor a C/C++ engine | whisper.cpp (C/C++ binary, CPU, DTW word times) or WhisperX/faster-whisper (CTranslate2 core, best forced alignment). Never author this. |
| Hypothetical in-process hot loop | N-API addon or stdio sidecar | Rust first, C++ only to link an existing engine | Only after a profile shows it. None exists today. |

Latency budget on any audit is a provider round trip (seconds) plus one FFmpeg
pass. A 0.1 s language difference is invisible next to that. A rewrite would
add an N-API boundary or second process, a second toolchain in the Dockerfile,
and a test rewrite — and change no verdict.

## How to get them right — the method is the upgrade

### A. Golden corpus first

`test/fixtures/qc/manifest.json`: every audit sample labelled per dimension and
verdict. Sources already on disk: Snow Wyrm — 4 rejected takes, the kept takes,
the Dec-12 black sheets, staging plates. Extract frames once, commit small
JPEGs. Without labels, every critic change is a vibe.

### B. Deterministic signal gate (free, fail closed)

`ffprobe` decode check + `blackdetect` / `freezedetect` / `signalstats`.
Honest metric names; delete the pseudo-identity arithmetic. Record
`qc_method: signal | signal+vlm`. A signal-only run returns `needs_review`,
never `kept`.

### C. Vision critic v2 (schema + references + frames)

- Structured output enforced with `responseSchema`: `subject_present,
  identity_match, wardrobe_match, hands_anomaly, invented_props,
  framing_match, screen_direction, action_match, lighting_match,
  motion_naturalness, end_state_match` + `reasons[]` + `verdict`.
- Per call: 5–7 frames (first, 25, 50, 75, last) scaled to ≤ 768 px long edge
  via FFmpeg, plus a 3-frame consecutive strip for temporal checks; the sheet,
  the plate, the staged plate, the action, the dialogue lines, the successor
  plate when `chain_to_shot_id` is set.
- Model chosen by a priced bakeoff over what the studio can already pay for
  (existing `GEMINI_API_KEY` / ADC): confusion matrix on the corpus + cost per
  audit + latency. Pin the winner in the doc. No stale hardcode.
- Calibration gate in vitest: 0 known-bad accepted as kept, ≤ 1 kept rejected.
  Live calls behind `STUDIO_LIVE`; recorded responses as always-on fixtures.
- Every audit call written to the ledger (budget law).

### D. Captions / transcribe (the ear)

- Tools: `dialogue_transcribe` (audio → `words[] {word, start_s, end_s,
  confidence, speaker}`), `captions_build` (words → SRT + kinetic ASS, reuses
  `generateKineticAssSubtitles`), `captions_verify` (WER vs the TTS script +
  max per-word timing error), `film_caption` (burn-in or sidecar).
- Key fact: every dialogue line is TTS-synthesized from a known script. This is
  **forced alignment against known text**, not open transcription — WER ≈ 0 by
  construction if the aligner is good. Pick the provider on measured timing
  error (ms/word) on `audio/sc01-shot03_line_1.wav`, not on reputation.
- Acceptance: WER = 0 vs script; word timings inside ~50 ms; pauses preserved.

### E. Regression and mutation

- Each critic change re-runs the matrix fixture test (fast, no spend).
- Mutation tests, Qoder's habit: drop the refs → `identity_match` must move;
  swap the successor plate → `end_state_match` must move; black frame → signal
  gate fails.

### F. Seal the loop

- `film_assemble` refuses a shot whose latest take is not `kept` (override
  logged). One resolver for `takes[]`; kill the drift.

## Ceilings — honest

- Captions: near-perfect. Known script + alignment. High ceiling.
- Vision critic: a strong checklist judge, not a director. Reliable on subject
  presence, identity/wardrobe vs refs, hand artifacts, invented props, framing,
  screen direction, action completed, lighting, end state. Weak on motion
  naturalness from stills (use the strip), comedic timing, whether the cut
  earns the moment. Expect disagreements with a human — that is what the matrix
  and fail-closed verdict are for.
- Neither ceiling depends on Rust or C++.

## Decision

Phases 0–2 in TypeScript + FFmpeg + one ASR provider (API or sidecar). No Rust.
No C++ authored. Revisit only with a profile showing an in-process hot loop.
