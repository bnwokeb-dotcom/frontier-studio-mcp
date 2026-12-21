# Advanced-Quality Upgrade Plan — audit + build order (2026-12-21)

Evidence-based. Every "true" line below was run or read this session.

## 1. State of record (verified)

| Fact | Evidence |
|---|---|
| Build clean, suite green | `npm run build` clean; `npm test` → 483 passed, 2 skipped (59 files) |
| 57 tools on one registry | `src/tools/*.ts` `.tool(` scan |
| Qoder's last four commits on `main`, **not pushed** | `8dd7733` generate lane · `4b44289` camera grammar · `e3f84b8` reference-to-video · `7b2da2d` chain_to |
| Local MCP answers | `127.0.0.1:3123/health` → `{"status":"ok","version":"0.1.0"}` |
| VPS MCP answers on the IP | `http://104.105.201.108/mcp/health` → 200 |
| Public hostname route is dead | `https://www.toolzhub.cc/mcp/*` → 404 (tunnel bypasses nginx; documented open item) |
| Qoder session died on quota | `bd9c07b5`—at 09:17 UTC 2026-12-21 (APINEX 402) mid-investigation of the QC constant |
| Snow Wyrm seq01 | 8 shots · `rough_cut.mp4` 44.2 s · 1536×672 · 24 fps · h264+aac |
| Spend | ledger 33 lines, net **$10.3136** |
| Takes drift | `shots[*].takes[]`: shot01 `[]`, shot02 pending×2, shot03 pending, shot04-06 rejected, shot07 `[]`, shot08 `[]` — while `jobs.json` says kept |

## 2. The lie in the QC (fix before anything else)

`src/qa/critic.ts` (`auditTake`) is the gate every download passes through. What it actually is:

- **Signal arithmetic dressed in film words.** `identityScore = 7.8 + 1.6 * min(1, yRangeAvg/180)`. It never opens the reference sheet. `kinematicsScore = 8.3 + log10(1 + meanYdif*10)` — motion, not acting.
- **The VLM branch never runs on the production path.** `job_download` (video.ts:897) and `video_import` (1103) call `auditTake` **without** `criticApiKey`. Only the harness runner passes one (`cfg.studioLive ? cfg.geminiApiKey : undefined`).
- **The VLM branch is itself thin when it runs**: hardcoded `gemini-2.0-flash`, free-text "JSON ONLY" prompt, 3 frames at 15/50/85 %, no schema, loose parse, `reasons` unvalidated.
- **`qc_vision_audit` is black/freeze detect only.** No vision.

Consequence: **9.3 / 9.4 on every kept take is a constant of the formula.** "QC kept" currently means "has contrast and motion". It says nothing about subject present, identity, wardrobe, hands, props, action, screen direction. This is the single most important defect — everything downstream (assembler, retakes, "production ready") was built on a number that cannot discriminate.

## 3. Build order — what "full advanced quality" means

### Phase 0 — Truth pass (½ day)
- Delete the pseudo-identity maths from `buildLocalAuditResult`. Keep a **signal gate** (decode, black, freeze, flat, frame-count) with honest metric names.
- Add `qc_method: 'signal' | 'signal+vlm'` to job entries. A signal-only run may return `needs_review`, **never `kept`**.
- `verdict` from VLM only; failure → `needs_review` (fail closed, no silent pass).
- **Acceptance:** the 4 rejected Snow Wyrm takes (`video_d34a`, `video_0e4c`, `video_db5d`, `ChBhODZj…`) and the black sheets score below the kept takes. No constant.

### Phase 1 — Vision critic v2 (the eye) — the one that judges
- **Structured output** (`responseSchema` / JSON schema enforced server-side), per dimension:
  `subject_present, identity_match, wardrobe_match, hands_anomaly, invented_props, framing_match, screen_direction, action_match, lighting_match, motion_naturalness, end_state_match` + `reasons[]` + `verdict`.
- **Inputs per call:** the sheet, the location plate, the staged plate, the shot's `action`, the shot's dialogue lines, successor plate when `chain_to_shot_id` is set — and **5–7 frames** (first, 25 %, 50 %, 75 %, last) plus one 3-frame consecutive strip for temporal checks.
- **Model:** pick by a priced bakeoff among the multimodal models the studio already pays for (Gemini 3 Flash/Pro over the existing `GEMINI_API_KEY` or ADC). `gemini-2.0-flash` hardcode is dead weight.
- **Wired at download** (`job_download`, `video_import`) and drives `takes[]` as the single source of truth (`kept | rejected | needs_review`).
- **Calibration gate (mandatory before it may reject):** run on the Snow Wyrm corpus — 4 known-bad + all kept takes + 2 staging plates → confusion matrix. Requirement: 0 known-bad accepted as kept, ≤ 1 kept rejected. Results stored in `test/fixtures/qc/`.
- **Budget law:** VLM audits are billed; log them on the ledger like any lane. Auto-retake policy: max 2, seed +1, stop.
- **Acceptance:** `render_shot → job_download` on a real take returns a judged verdict with per-dimension scores traceable to frames; mutation-proved (drop the refs → identity score changes).

### Phase 2 — Captions / transcribe (the ear)
- New tools (none exists today):
  - `dialogue_transcribe` — audio path → `words[] { word, start_s, end_s, confidence, speaker }` (word-level).
  - `captions_build` — `words[]` → `.srt` + kinetic `.ass` (reuse `generateKineticAssSubtitles` in `clipping/pipeline.ts`).
  - `film_caption` — burn-in or SRT sidecar on an assembled cut.
  - `captions_verify` — transcript vs the known TTS text.
- **Provider bakeoff on one file** (`audio/sc01-shot03_line_1.wav` + a 30 s cut excerpt): Gemini audio understanding (existing key) vs WhisperX sidecar on the VPS CPU. Pick the winner on measured WER + timing error.
- The current `clip_plan_viral` takes `words: TimedWord[]` as an **input** with no producer — this closes that hole.
- **Acceptance:** WER = 0 vs the TTS transcript on shot03 line; word timings within 50 ms of the stem duration; full-cut SRT generated and screenshot/sidecar attached to the release.

### Phase 3 — Seal the loop
- `film_assemble` refuses to cut a shot whose latest take is not `kept` (or explicit override recorded).
- Resolve the `takes[]` drift — one resolver, one truth.
- Re-run Snow Wyrm seq01 through the new critic → honest per-shot verdict; re-assemble from today's taking.

### Phase 4 — Deploy
- `git push origin main` (4 commits ahead now).
- Rebuild VPS container, verify the sha inside the running container.
- Fix the Cloudflare route (`mcp.toolzhub.cc` → nginx or 8090) — open item since 12-17.

### Phase 5 — Craft (only after 0–3 pass)
- Audio mix onto the cut (dialogue placement against measured word timings, loudnorm −14 LUFS).
- Grade, export verification, thumbnail still (exists, 16×9), publish.

## 4. The TopView question — honest

TopView is a one-click UGC ad vending machine: avatar library, templates, auto-captions, auto b-roll. We are a shot-by-shot control plane: staged frames, camera grammar, reference-to-video identity conditioning, first+last bridging, chain_to continuity, dialogue DNA/scanner, ledger. Different products.

- **Surface / speed:** they win. Don't compete there.
- **Control / continuity / cost per take:** we can beat them — **after Phase 0–2**. The model ceiling is the same public frontier (Omni Flash 1.2, NB3, Vultr H3, Gemini TTS); the edge is the harness.
- **Today's claim status:** cannot honestly assert "raw quality". No discriminating QC exists, the 44.2 s cut predates the Omni re-renders and has no captions, and the take verdicts are pending/rejected.
- **After Phase 0–2:** we can assert per-take measured subject/identity/action judgement, continuous hand-offs, word-accurate captions, and a re-assembled proof — the preconditions of anything that outclasses TopView.

## 5. Industry-standard readiness — the gate that matters

| Standard | Today | After 0–2 |
|---|---|---|
| Measured per-take quality | ✗ constant 9.3 | ✓ VLM rubric + calibration matrix |
| Continuity across cuts | ✓ chain_from / chain_to / plates | ✓ verified by end_state_match |
| Camera authorship | ✓ enum + 10 presets reach the prompt | ✓ unchanged |
| Word-accurate captions | ✗ no ASR | ✓ |
| Audio matched to picture | partially (stems, no placement) | ✓ |
| Take state single-source | ✗ drift | ✓ |
| Deployed at hostname | ✗ 404 route | ✓ |
| Reproducible proof | partial (cut predates re-renders) | ✓ re-assembled on judged takes |

## 6. Execution log (2026-12-21, this session)

### Phase 0/1 — shipped
- Honest signal gate: FFmpeg-measured defects only (decode/black/freeze/flat/frame-count/flicker/overexposed). It never returns `kept`; clean signals without a VLM verdict return `needs_review` with `qcMethod: "signal"` and `score: null`.
- The pseudo identity/kinematics formula is deleted. Metrics are honest numbers (`blackRatio`, `freezeRatio`, `lumaRangeAvg`, `meanLuma`, `lumaMotionAvg`, `maxLumaJump`, ...).
- Critic v2: structured Gemini call (`responseSchema`), 11 dimensions, character sheet(s), location plate, staged plate, successor plate, dialogue lines, 5 keyframes + 3-frame motion strip. Auth ladder: API key, then Vertex ADC on 401/402/403/404/429.
- Judge output is categorical (`pass|minor|fail|absent|na`), mapped in code (`pass=10, na=9, minor=7, fail=3, absent=0.5`). A take is kept only when every dimension is pass or na. Reason: numeric 0-10 scores compressed to ~7 on clean takes, and a mean-vs-threshold rule accepted 3 known-bad takes.
- Calibration gate `src/qa/calibration.ts` (0 known-bad accepted, <= 1 kept rejected) + `scripts/qc-calibrate.mjs` (billed, ledgered).

### Calibration result (live, Vertex ADC)
- Corpus relabelled from visual contact-sheet review: 17 of 18 legacy "kept" takes were false positives from the old constant formula. 1 genuinely clean take remains (`video_7537ae031a7d4e6596b56355`).
- Final run: **PASSED** - items=26, falseKept=0, keptRejected=0, badNeedsReview=0, est $0.1535, 312974 tokens. Fixture: `test/fixtures/qc/snow_wyrm_calibration_2026-12-21.json`.
- Mutation proof: same take with the character sheet -> identity 3 (rejected); without it -> identity 10. The sheet changes the judgement.

### Phase 2 - captions (shipped)
- `dialogue_transcribe`, `captions_build`, `captions_verify`, `film_caption` (61 tools total).
- Two engines, one `TimedWord[]` contract: forced alignment of the known TTS script onto detected speech (offline, deterministic, WER 0 by construction) and Gemini open transcription (billed, ledgered) when no script is known.
- Bakeoff on `audio/sc01-shot03_line_1.wav` (1.800 s, script "Show me the boy."): align WER=0, last word end 1.800 s; Gemini heard "You said that to me too" (WER 1.5, 853 tokens, $0.000858). The two disagree because the stem's speech does not match the current script - a stale stem or an edited line. Alignment cannot detect that by design; the Gemini cross-check can. Decision: keep both engines and cross-check before trusting a caption set.

### Phase 3 - seal (shipped)
- `film_assemble` refuses to cut a shot whose selected take is not kept; `allow_unkept: true` overrides and is recorded in `timelines/assemble_overrides.jsonl`.
- One resolver `src/store/takes.ts` (`resolveShotTakes`) unions `takes[]` and `jobs.json`; a legacy `kept` verdict without `qc_method` is not evidence (pre-v2 constant score) and resolves as `needs_review`.
- Fresh verdicts applied to `film_snow_wyrm_test` (`scripts/qc-apply-verdicts.mjs`): 24 job verdicts, 1 kept, 23 rejected.
- Re-assembly: **refused** - 7 of 8 shots have no kept take (sc01-shot01, 03, 04, 05, 06, 07, 08). Only sc01-shot02 has a verified clean take. The film cannot be honestly assembled as a complete cut from today's taking; re-renders are required.
