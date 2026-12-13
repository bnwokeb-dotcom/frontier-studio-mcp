# Frontier Studio v3 — Production-Ready Design

Status: approved direction (operator, 2026-12-12), pending spec review
Date: 2026-12-12
Supersedes: `frontier-studio-mcp` (v1, this repo) as the production target;
`frontier-studio-v2` as the architectural base. Both remain as reference
implementations until v3 reaches parity.

## 1. Context and evidence

Two existing implementations were audited on 2026-12-12:

- `frontier-studio-mcp` (this repo): 48 source files, 53 tools, 9 MCP
  prompts, 383 tests passing / 2 skipped (live paid smokes). Contains the
  only working voice-casting, character-sheet generation, storyboard,
  staging, soundstage, grading, lipsync, and multi-track OTIO departments.
  Carries bloat (vendored clones, SaaS stubs), an unauthenticated HTTP
  surface, a dirty working tree, and no world-bible entity.
- `frontier-studio-v2`: 13 source files, 18 tools, 9 tests passing against
  real FFmpeg media. Clean single-service core, pluggable video-lane
  contract (local / Vultr / BYOM custom / import), zero-config defaults,
  token-gated loopback UI. Missing voice, sheets generation, storyboard,
  soundstage, grade, and continuity law entirely.

External research performed 2026-12-12 (GitHub API and Google Cloud docs
fetched directly; web search was unavailable):

- Voice engines, licenses verified live: F5-TTS (MIT), CosyVoice
  (Apache-2.0), Chatterbox (MIT), GPT-SoVITS (MIT, few-shot fine-tune),
  VoxCPM / Qwen3-TTS / OmniVoice / Kokoro (Apache-2.0), WhisperX (BSD-2),
  Demucs (MIT). Coqui XTTS rejected as default (repository stale since
  2024, restrictive model terms). IndexTTS and Fish-Speech rejected until
  license is verifiable (`NOASSERTION`).
- Google Cloud surface verified in official docs: Vertex AI hosts Veo 3.1
  (video with audio), Imagen / Nano Banana image models, Gemini-TTS
  (style-steerable, multi-speaker), Chirp 3 HD stock voices, Chirp 3
  Instant Custom Voice (consent recording + ≤10s reference audio →
  voice cloning key via `generateVoiceCloningKey`; Google now directs new
  users to Gemini voice replication), Speech-to-Text, Cloud Storage,
  Secret Manager, Cloud Tasks, Cloud Run / GPU Compute Engine.
- Comparable open-source production MCPs (`film-engine`,
  `storyboard-viewer`, Seedance camera-control library) are MIT-licensed
  but young and unproven (1–484 stars). Borrow concepts and data;
  adopt no codebase wholesale.
- TopView MCP: hosted remote service, token-gated, MCP workflows excluded
  on the Unlimited plan (per local recon notes in `.mcp.json`). Decision:
  clean-room build. No reverse-engineering or cloning of TopView's closed
  backend, no circumvention of its plan gate. If a legitimate paid TopView
  token is ever held, it may be added as a BYOM lane through its public
  interface only.

## 2. Goals

1. One production suite that takes a film from world bible to a
   Resolve-ready export: worldbuilding, character and location bibles,
   generated sheets/plates, storyboard and staging, validated shot table,
   locked character voices built from voice samples, dialogue production,
   soundstage, video lanes, QC, assembly, grade, multi-track export,
   publishing cuts.
2. Production quality by law, not by prompt hope: completeness gates,
   verbatim geo-locks, locked voices, ledger money truth, signal QC,
   loudness standards, human approval gates at casting and sheet lock.
3. Quality code: strict TypeScript, single service core, lanes behind
   interfaces, TDD (red-green-refactor), no placeholder or unwired
   features presented as working, pinned dependencies, adversarial
   verification before any "done" claim.

## 3. Non-goals

- No general-purpose video hosting, billing, or multi-tenant SaaS.
- No cloning of any real person's voice without a stored consent artifact.
- No dependence on a single provider: every paid capability sits behind a
  lane interface with at least two implementations or an import fallback.
- No vendor model code vendored into this repository. Python voice
  engines run as sidecars (VPS or cloud GPU), called over a small HTTP
  contract.

## 4. Governing principles (best practices)

1. **Laws over prompts.** Identity, geography, voice, and budget are
   enforced by the store and refused at write time, not requested in
   prompt text.
2. **Plain files, verifiable truth.** The studio is a directory tree of
   JSON + Markdown + media with SHA-256 manifests. No database required
   to audit or migrate a production.
3. **Lanes behind interfaces.** Video, voice, image, and transcription
   providers implement one contract each (`verifyModel`, `estimatePrice`,
   `submit`, `status`, `result`). Adding a provider never touches the core.
4. **No fake completions.** Every artifact is probed (ffprobe, magic
   bytes, loudness scan, duration) before it is recorded as kept.
5. **Money truth.** Paid lanes reserve → reconcile to actual cost →
   refund dead jobs exactly once. Ledger is append-only JSONL.
6. **Consent first for voices.** A voice clone exists only with a stored
   consent artifact (verbatim script recording where the provider
   requires it, plus a production consent note). Auditions are generated
   and human-picked; the pick is locked, not guessed.
7. **Human gates where taste lives.** Sheet lock, voice casting, take
   selection. The machine proposes and proves; a human approves identity.
8. **Honest capability labels.** Signal QC is not visual QC. Muxing a
   dialogue stem onto a clip is not generative lipsync. Dead or unwired
   paths are disclosed in tool output, never hidden.
9. **Safe by default.** Loopback-only UI, token required for any remote
   surface, secrets via environment/Secret Manager only, Docker publishes
   on loopback only.
10. **Evidence before claims.** Tests, builds, and live-smoke transcripts
    are run and shown. "Production-ready" is a test report, not an adjective.

## 5. Architecture

```
                ┌─────────────────────────────┐
  MCP clients ─▶│  Frontier Studio v3 (TS)     │
  (Codex/Claude)│  stdio primary, HTTP loopback│
  Browser UI ──▶│  service core + tool surface │
                └──────┬───────────────┬──────┘
              lane     │               │ lane contracts
              contracts│               │
        ┌──────────────▼──┐   ┌────────▼───────────────┐
        │ Google Cloud    │   │ VPS sidecars (Python)  │
        │ Vertex: Veo,    │   │ F5-TTS / CosyVoice /   │
        │ Imagen, Gemini- │   │ Chatterbox / Kokoro,   │
        │ TTS+replication,│   │ WhisperX, Demucs       │
        │ Chirp HD, STT   │   │ (HTTP, pinned versions)│
        │ GCS, Secret Mgr │   └────────────────────────┘
        └─────────────────┘
  Also: Vultr H3 lane, BYOM custom lane, Gemini image lane,
  ElevenLabs lane, Chrome bridge (optional, isolated), FFmpeg local.
```

Repository layout (v3, new directory `frontier-studio-v3`):

```
src/config.ts        env loading, zero-config local defaults
src/service.ts       core: registry, ledger, shot/asset law (v2 pattern)
src/store/           film/asset/shot/sequence/world stores (ported laws)
src/media.ts         ffprobe/ffmpeg: probe, QC, tail frame, grade, loudnorm
src/prompt.ts        lane-neutral prompt composition
src/lanes/video/     local, vultr, google-veo, custom(byom), vertex
src/lanes/voice/     google(chirp/gemini), elevenlabs, vps-sidecar, kokoro, import
src/lanes/image/     google-imagen, gemini, bridge-prompt-only
src/lanes/transcribe/ google-stt, whisperx-sidecar
src/voice/enroll.ts  sample intake, cleanup, segment pick, consent, profile
src/voice/audition.ts fixed casting lines, lane fan-out, scoring files
src/tools/           MCP surface grouped by department
src/prompts/         director/cinematographer/soundstage prompt workflows
src/http.ts          loopback UI + token-gated REST/MCP HTTP
web/                 operator UI: bibles, sheets, storyboard, casting, takes
voice-sidecar/       Python service (pinned): TTS engines + WhisperX endpoints
test/                node:test + vitest suites, fixtures, no network spend
docs/                directing guide, lane contracts, license register
```

## 6. Domain specifications

### 6.1 World bible (new in v3 — absent from both predecessors)

Asset kind `world` plus per-film `world/` bible: premise and rules,
timeline/history, geography hierarchy (world → region → location),
factions and cultures, technology/magic constraints, visual style bible
(palette, stock, lens family), naming and language conventions, continuity
notes. Shots and locations reference the world; prompt composition pulls
style-bible clauses automatically. `universe_links` from v1 becomes real
cross-film linking with existence checks. The bible is a locked,
versioned document: edits create a new version, shots record which
version they were built against.

### 6.2 Character bible and sheets

Completeness law (ported from v1, proven): a character asset requires
`descriptor.md`, `voice.md`, `acting.md`; `biological_markers.json`
(iris hex, bone structure, signature marks, ancestry, locomotion,
surface) and optional `parent_dna.txt` inheritance for creatures and
variants. Wardrobe/prop references attach as files.

Sheet generation produces the locked identity artifact:
`sheet.png` turnaround (humanoid headless 3-panel law; creature
orthographic elevation law) via image lanes (Google Imagen, Gemini, or
bridge prompt-only for $0 Flow generation). Generated sheets are
candidates — versioned, human-approved, then locked. `keyframe_build`
does the same for location plates with a mandatory light statement.
`staging_build` composites characters onto plates from real sheet/plate
pixels before any video spend (strict-staging gate). Identity QC:
face-embedding self-consistency score recorded per sheet version once
the embedding sidecar endpoint exists; until then, dimensions + human
approval are the gate, honestly labelled.

### 6.3 Location bible and geo-lock

`geo_block.md` per location: landmarks, frame sides, camera side, 180°
axis. `sequence_lock_geo` freezes one block per sequence; every shot in
the sequence must carry it verbatim or creation/update refuses
(ported v1 law with tests). Director's-desk staging compiles marks and
camera positions into a geo draft and validates axis preservation.

### 6.4 Storyboard studio

`storyboard_build`: pixel-anchored 2×2 / 2×3 / 2×4 contact sheets from
locked sheets, plates, and geo; optional panel slicing into per-shot
frames. Panels can seed first frames (strict staging). UI storyboard
pane shows panels beside the shot table; approving a panel marks the
shot staged. An animatic assembly (panels + shot durations + temp
dialogue) is produced by the existing assemble path for timing review
before any paid render.

### 6.5 Shot table and continuity

Shot record: action (picture beat), verbatim geo, refs, structured
camera block (lens enum, rig, movement, framing, eyeline, depth of
field), cinematics block (film stock, lens glass, lighting setup,
color temperature, atmosphere enums), aspect ratio, continuity type,
chain-from, audio block, duration, takes with verdicts.
`shot_table_validate` lints the whole table (blank cells, placeholder
sentinels, axis breaks, unregistered refs, unlocked voices).
`sequence_state_plan` / `sequence_take_record` track frame-to-frame
state and chain depth with forced re-anchor on long chains.

### 6.6 Voice Lab — samples, casting, consistency (flagship)

Best-practice pipeline, engine-agnostic:

1. **Enroll** (`voice_sample_enroll`): ingest a recording →
   normalize 48kHz mono PCM → trim silence → loudness normalize →
   noise/clipping/SNR measurements → transcribe + word-align
   (WhisperX sidecar or Google STT) → select the best expressive
   reference segment (duration target per lane; Google ICV wants
   ≤10s as close to 10s as possible, natural pauses, minimal noise,
   same room for consent and reference) → store `voice_sample.wav`,
   `voice_sample_transcript.md`, measurements in `voice_profile.json`.
2. **Consent**: where a provider requires it (Google: verbatim consent
   statement recording, exact script per locale), the enroll flow
   records and stores it as a gating artifact. No consent artifact →
   no clone minting, on any lane. Internal voices generated by TTS
   engines record synthetic-origin consent notes instead.
3. **Mint keys per lane**: Google cloning key / Gemini replication
   reference, ElevenLabs cloned `voice_id`, F5-TTS/CosyVoice reference
   clip paths. All keys live in the profile; the secret key material
   follows provider rules (Google keys are client-side per request).
4. **Audition** (`voice_audition_render`): a fixed casting script
   (neutral, emotional, low-volume, character-signature lines) rendered
   through every configured lane into an `auditions/` folder. A human
   picks; the pick locks `voice_provider` + `voice_id` on the character.
5. **Render** (`dialogue_render`): per-line routing from the locked
   profile; SSML/pause control where supported; output 48kHz WAV stems,
   loudness-verified, silence-trimmed. `dialogue_import` accepts human
   or external-AI takes with the same verification (non-silent, −75dB
   floor check, normalization).
6. **Consistency QC** (`speaker_consistency_score`): speaker-embedding
   cosine distance of each rendered stem against the enrolled reference,
   recorded on the take. Drift beyond the production threshold flags
   the take for re-render. Thresholds are measured on the benchmark
   set (Phase 2), not invented.
7. **Acoustic treatment** (`acoustic_match`): convolution with room
   impulse profiles per location, −14 LUFS dialogue target, so the
   same voice stays intelligible in every space.
8. **Cast law**: dialogue lines carry `voice_ref`; render refuses a
   line whose voice is not a registered, locked character.

Voice lanes: `google` (Gemini-TTS replication / Chirp HD stock voices /
legacy ICV keys), `elevenlabs`, `vps` (F5-TTS default candidate,
CosyVoice/Chatterbox benchmarked behind the same HTTP contract),
`kokoro` (fast CPU stock voices for scratch/animatic), `import`.

### 6.7 Video lanes

`local` (FFmpeg plate animation, $0 previs — always works), `vultr`
(MiniMax H3, tiered pricing, tail-frame chaining, repair extend/restyle),
`google-veo` (Vertex Veo, first/last frame where supported — premium
hero lane, native audio never trusted for dialogue identity),
`custom` BYOM (any provider implementing the four-call contract),
`vertex` (retained from v1 where viable), `import` ($0 external takes:
Flow/Veo/Kling/local, probed + QC + tail frame). Paid-lane gate order:
model verify → API key → `STUDIO_LIVE=1` → budget → first-frame plate →
submit/reserve → poll → download/probe/QC → reconcile. Retention
warnings when provider content is about to expire.

### 6.8 Soundstage

`dialogue_render` / `dialogue_import`, `acoustic_match`,
`soundscape_build` (procedural beds or looped source), SFX library with
license provenance per file (CC0/public-domain only by default; live API
fetches record source license), `score_arrange_dynamic` (multi-state
stems, −23 LUFS EBU R128 master), music-bridge prompts for external
music generation. All stems 48kHz; masters 24-bit WAV, delivery copies
16-bit/AAC as required.

### 6.9 Editorial, QC, finishing, export

- `film_assemble`: per-shot stems (video + A1 dialogue + A2 soundscape/
  SFX + A3 score), loudnorm to the production's loudness target
  (configurable: −23 LUFS broadcast / −14 LUFS streaming), true-peak
  ceiling −1 dBTP.
- `film_grade`: stock emulation, grain, era, aspect masking (ported v1;
  v2's unused `gradeVideo` lesson — every helper gets a tool and a test).
- `shot_lipsync`: dialogue stem mux onto rendered shots, honestly
  labelled as mux, not generative lip movement.
- `qc_vision_audit`: ffprobe + blackdetect/freezedetect + loudness scan.
  Labelled signal QC; visual-performance judgement remains human review
  in the UI take-picker.
- `film_export_xml`: FCPXML 1.10 (V1+A1+A2+A3) + OTIO + CMX3600 EDL with
  absolute `file:///` URIs for DaVinci Resolve.
- `film_publish` + clipping: captioned 9:16 verticals, hook cards,
  loudness-safe masters, WebVTT/SRT sidecars from WhisperX alignment.
- Captions are produced from aligned transcripts, verified against
  stem duration. Accessibility is a QC line item, not an afterthought.

### 6.10 Data layout and integrity

```
STUDIO_ROOT/studio.json
films/<film_id>/
  film.json  world/ (bible versions)  ledger.jsonl  jobs.json
  assets/characters/<id>/  descriptor.md voice.md acting.md
        biological_markers.json parent_dna.txt voice_sample.wav
        voice_profile.json consent/ sheet.png auditions/
  assets/locations/<id>/   descriptor.md geo_block.md plate.png ir/
  assets/props|styles/<id>/ descriptor.md image.png
  generated/  audio/ (stems, soundscape, score_master.wav)
  shots/<shot_id>.json  renders/<job_id>/  timelines/  storyboards/
```

Atomic writes (temp + rename), path-traversal-safe IDs, SHA-256 manifest
per film for archival verification, 3-2-1 backup guidance in docs
(3 copies, 2 media, 1 off-site — GCS archive class recommended).

## 7. Provider matrix and cost control

Defaults must work with zero configuration and zero spend (local lane,
prompt-only image mode, import). Paid lanes refuse before spend unless
key + `STUDIO_LIVE=1` + film budget all pass. Per-1M-character / per-second
pricing is read from each lane's own price table and recorded in the
ledger with estimated-vs-actual reconciliation. Google Cloud spend is
additionally bounded by project budgets/alerts (operator-side), Vertex
quotas reviewed per region at setup (doctor reports region + model
availability).

| Capability | Default ($0) | Primary paid | Alternatives |
|---|---|---|---|
| Video | local previs, import | Vultr H3 | Google Veo, BYOM custom, Vertex |
| Image (sheets/plates/storyboard) | prompt-only + bridge | Google Imagen/Gemini | ElevenLabs n/a; Gemini lane |
| Voice clone | VPS sidecar (F5-TTS) | Google replication, ElevenLabs | CosyVoice, Chatterbox, GPT-SoVITS fine-tune |
| Stock TTS | Kokoro (VPS CPU) | Google Chirp HD / Gemini-TTS | ElevenLabs stock |
| Transcription | WhisperX (VPS) | Google STT | — |

## 8. Security and operations

- UI binds loopback only; any HTTP exposure requires `STUDIO_HTTP_TOKEN`
  (Bearer) or an authenticated proxy. CORS denied by default. Docker
  Compose publishes loopback only. The v1 unauthenticated-SSE posture is
  explicitly not carried forward.
- Secrets: `.env` locally (gitignored), Google Secret Manager in cloud
  deployments. `doctor` reports presence, never values.
- VPS sidecars bind loopback or a private network/VPN only; access via
  SSH keys, firewall default-deny. Sidecar HTTP contract carries a shared
  token and no public ingress.
- Chrome bridge, if retained, is an optional isolated lane process —
  never a core dependency (v2 lesson).
- Supply chain: direct dependencies only where possible, lockfile
  committed, licenses registered in `docs/LICENSES.md` (SBOM-lite),
  Python sidecar deps pinned in `voice-sidecar/requirements.txt` with
  matching licenses (MIT/Apache/BSD only by default).

## 9. Licensing, consent, and provenance

- Code default: MIT (v1/v2). Sidecar engines restricted to
  MIT/Apache-2.0/BSD unless the operator explicitly approves another
  license per engine, recorded in the license register.
- Voice consent artifacts are production records: who consented, when,
  verbatim script version, scope of use. Real-person cloning without one
  is refused by `voice_sample_enroll`.
- SFX/music assets carry per-file provenance (source, license, date).
- Outputs embed provenance metadata where the toolchain supports it
  (file metadata fields; C2PA where a lane provides it), and the studio
  manifest records generator lane + model + prompt hash per artifact —
  an audit trail from export back to bible version.

## 10. Quality gates (definition of production-ready)

Per phase, all must pass before moving on:

1. `npm run build` clean under strict TypeScript.
2. Full test suite green (v1's 383-test discipline carried over;
   fixtures only, zero network spend; live smokes opt-in via
   `STUDIO_LIVE=1` + keys, self-skipping otherwise).
3. New features ship with tests written first (red → green → refactor).
4. No dead code: every exported helper is reachable from a tool or a
   tested path (the v2 `gradeVideo` rule).
5. `studio_doctor` reports per-lane readiness truthfully (ffmpeg,
   ffprobe, keys, sidecar health, model catalog verification).
6. Adversarial verification pass (independent critic / gauntlet) on
   money, geo-lock, voice-lock, and path-safety laws before Phase 6.
7. README + directing guide describe only wired capabilities.

## 11. Build phases and acceptance criteria

- **Phase 0 — Foundation.** Commit v1's dirty tree as the reference
  archive. Create `frontier-studio-v3` from the v2 core (git-init,
  strict TS, node:test). Acceptance: v2's 9 tests pass in v3; layout
  per §5.
- **Phase 1 — Core law.** Port v1 asset/shot/sequence stores, geo-lock,
  cinematics enums, budget ledger, and their tests. Acceptance:
  completeness refusals, verbatim geo, ledger reserve/reconcile/refund
  all test-proven in v3.
- **Phase 2 — Voice Lab + Google lanes.** Enroll pipeline (ffmpeg +
  WhisperX sidecar on operator VPS or local), consent artifacts,
  audition rendering, Google voice lane (replication/Chirp), ElevenLabs
  lane, Kokoro scratch lane. Benchmark F5-TTS vs CosyVoice vs
  Chatterbox on the fixed audition set; default is whichever passes
  consistency + intelligibility measurements. Acceptance: one character
  enrolled from a 10s-class sample, audition picked, dialogue rendered
  through two lanes, consistency scores recorded.
- **Phase 3 — Image departments.** Sheets, keyframes, staging,
  storyboard via Google image lane + prompt-only mode; storyboard UI
  pane. Acceptance: a sequence boarded from locked assets with zero
  paid calls in prompt-only mode, and with Imagen in paid mode.
- **Phase 4 — Editorial completion.** Assemble with stems, grade,
  lipsync-mux, OTIO 3-stem export, publish/clipping, captions.
  Acceptance: Resolve-importable timeline from a fully local + import
  production at $0 spend.
- **Phase 5 — World bible + validation.** World asset kind, versioned
  bible, shot-table validation, director's desk. Acceptance: world
  clauses visibly compose into render prompts; invalid tables refuse.
- **Phase 6 — Hardening.** Security pass, license register, Docker
  loopback, gauntlet verification, docs. Acceptance: §10 gates all
  green; a full end-to-end film produced bible→export as the
  reference proof.

## 12. Risks and mitigations

- **Veo cost and voice drift** → Veo is an opt-in premium lane; dialogue
  identity always from locked stems, never native model audio.
- **Local cloning quality variance** → benchmark gate in Phase 2 before
  any engine becomes default; lanes are swappable by design.
- **Provider churn** (model names, endpoints, quotas) → pinned model IDs
  in lane config, `verifyModel` at doctor/submit, fixtures for contract
  tests.
- **VPS capacity unknown** (CPU-only vs GPU) → sidecar contract is
  transport-agnostic; Kokoro/WhisperX run on CPU, heavy cloning can
  burst to a Google GPU VM behind the same endpoint. Operator to
  confirm VPS spec during Phase 2.
- **License drift in model ecosystems** → license register reviewed at
  each phase gate; non-permissive engines stay out by default.

## 13. Decision log

- Build v3 (v2 core + v1 departments), not in-place v1 upgrade and not
  adoption of `film-engine`. Rationale: v1 has the departments but also
  the bloat and unsafe HTTP posture; v2 has the architecture but not the
  departments; `film-engine` is unproven.
- Google Cloud-first hosted lanes (Vertex Veo/Imagen, Gemini/Chirp
  voices, STT, GCS) with Vultr/BYOM retained — operator decision,
  2026-12-12. VPS hosts OSS voice sidecars — operator decision.
- TopView: clean-room, no clone (see §1).
- Voice cloning legality: consent artifact is a hard gate, following
  Google's own consent-statement requirement as the floor for all lanes.

## 14. Open operator inputs (defaults chosen so planning proceeds)

1. VPS specification (GPU/VRAM or CPU/RAM/disk/OS) — settles sidecar
   placement in Phase 2; default assumption until answered: CPU-capable,
   GPU cloning bursts to cloud.
2. Google Cloud project, region, and billing alerts — settles Vertex
   quota checks in `doctor`; default: `us-central1` or operator region.
3. Hero-character voice strategy: zero-shot lane clone vs GPT-SoVITS
   fine-tune — decided by Phase 2 benchmark measurements, per character.

## 15. Appendix A — Vertex AI capability map and usage recipes (2026-12-12)

Source: official Google Cloud / Gemini API docs fetched 2026-12-12.
Model IDs are pinned per lane config; `doctor` verifies availability per
project/region (global endpoints where noted).

### 15.1 Video: Gemini Omni Flash 1.2 (`gemini-omni-1.2-flash`) and Veo 3.1

Omni Flash 1.2 (Interactions API, Vertex `global` or Gemini API):
3–15s output, 360p/720p/1080p/4K (1080p/4K upscaled), 24 fps, native
audio, aspect 16:9 or 9:16, reproducible `seed`. Pricing ≈ $0.023/s
360p, $0.07/s 720p, $0.104/s 1080p, $0.209/s 4K.
Modes that map directly onto our shot law:

- **Subject/reference-to-video:** up to 6 reference images (max 3 per
  character, 2 characters) — our locked sheet/plate set *is* the
  element/ingredient set. Up to 3 reference videos (3–10s) or 1 (11–15s).
- **First+last frame interpolation:** two locked frames → 3–10s shot.
  Storyboard panel pairs become shot boundaries.
- **Extension:** per-turn extend, ≤30s total — long takes without
  re-rendering the head.
- **Conversational edit:** multi-turn natural-language edits preserving
  the rest of the scene — our `repair_shot` (restyle/fix) without a
  separate edits endpoint.
- Delivery: inline base64 or `gcs_uri` (use GCS for ≥1080p), sync/async
  (`background: true`), interactions retained 7 days.

Veo 3.1 (`veo-3.1-generate-001`, fast/lite variants): 4/6/8s, sampleCount
1–4, aspect 16:9/9:16, 720p/1080p/4K, `personGeneration: allow_adult`,
seed, long-running operation polled to completion, output to GCS.
Role in v3: premium hero-shot lane where its motion/physics quality
justifies cost; Omni Flash is the volume lane (cheaper per second,
longer clips, editing turns). Vultr H3 remains the budget lane.

**Prompt recipe (compiled from our structured shot record, per Google's
video prompt guide):** subject → action (sequenced beats + subtle
expressions) → scene/context → camera angle → camera movement → lens/
optics → lighting/tone/style/ambiance → temporal pacing → audio in
separate sentences → negative prompt as bare nouns (never "no/don't").
Our camera/cinematics enums feed this verbatim; nothing is free-prose.

### 15.2 Image: Nano Banana 3, Nano Banana Pro, Nano Banana 2.1

- **Nano Banana 3** (`gemini-nano-banana-3`): 1K/2K/4K/8K, native alpha
  PNG, layer decomposition (3–6 full-canvas layers), object segmentation
  cutouts, dense depth/normal maps, direct upscale task, hard mask-based
  editing (unmasked pixels preserved), thinking levels, image-search
  grounding. ≈$0.034/1K, $0.050/2K, $0.113/4K, $0.340/8K (Standard).
  Production uses: character cutouts for staging composites (segmentation
  + alpha), plate extension/outpainting, depth maps for director's-desk
  geo drafts, 8K sheet masters downscaled for panels.
- **Nano Banana Pro** (`gemini-3-pro-image`): reasoning-driven, studio
  4K, precise text rendering, complex layouts. ≈$0.134/1K-2K,
  $0.24/4K. Production uses: labelled turnaround sheets, storyboard
  contact sheets with legible panel text/numbers, poster/key art.
- **Nano Banana 2.1** (`gemini-nano-banana-2.1`): multi-turn consistency
  at volume speed. Production use: per-panel storyboard generation
  carrying the same reference images turn after turn.

**Storyboard recipe (best quality):** (1) Gemini multimodal model breaks
the sequence into panels from bible + shot table (1M-token context holds
the whole film bible); (2) each panel rendered per-panel (not one sheet
image sliced after) with locked sheet + plate reference images attached,
Nano Banana 2.1/3, thinking `high` for hero panels; (3) panel text via
Pro lane when labels needed; (4) first+last panel frames feed Omni/Veo
interpolation; (5) animatic from panels before paid video spend.
Per-panel generation with identical references beats slicing a contact
sheet for identity consistency; contact sheets remain the cheap path.

### 15.3 Voice: Gemini 3.8 Flash TTS + voice replication; Chirp 3 HD

`gemini-3.8-flash-tts` (flagship creative, 130 languages; Flash-Lite for
volume, 101 languages): studio-grade fidelity, emotional range,
regional dialects, long-form multi-turn stability (voice identity,
timbre, volume, room tone held across extended dialogue).
Pricing ≈ $0.00225 per 10s audio (Standard, 2026), Batch half.
Character-profile mechanics that matter:

- **Replication:** 60s clean natural reference (longer = better) +
  consent recording of the verbatim per-language statement
  ("I am the owner of this voice and have consented…"), both WAV
  24kHz mono 16-bit, same mic/room. Transcript of consent is verified
  server-side; mismatch fails creation.
- **Stored voice** (`store:true`): persistent `voice_...` ID in the
  project, list/get/delete via Voices API, expires 1 year after last
  use (use renews). This is the production default for locked casts.
- **Replication key** (`store:false`): client-held `voicekey_...`,
  7-day expiry — for privacy-sensitive one-offs only.
- **Acting control:** per-turn `speech_metadata` (speaker + style) —
  text is verbatim transcript, so directions must never be typed into
  the spoken text. Inline point events only: `<laugh>`, `<sigh>`,
  `<breath>`, `<short pause>`. Multi-speaker: `speaker` on every turn.
  Voice design personas are built once, then carried by ID with minimal
  per-line style — exactly our locked-profile model.
- **Chirp 3 HD / Instant Custom Voice:** stock HD voices for scratch
  casting; legacy ICV keys (≤10s reference + consent, pace/pause/IPA
  pronunciation, limited language transfer) remain usable where minted.
  New work defaults to Gemini replication.

Quality assessment: on paper this is the strongest hosted character
voice system available to us — persistent stored voices, acting control
per turn, dialects, and drift-resistant long-form delivery, at
~$0.0002/second. v3 still verifies rather than trusts: audition gate at
casting, speaker-consistency scoring per stem, loudness normalization
to our 48kHz/edit chain (Google output is 24kHz WAV — resample, never
pretend it is a 48kHz master recording).

### 15.4 Transcription, music, planning models

- **Gemini Transcribe 1:** ≤8h audio, word-level timestamps, 8-speaker
  diarization, 1000-term custom vocabulary (character/place names),
  93 languages — powers enroll alignment, caption generation, and
  dialogue-import verification. WhisperX sidecar remains the $0 path.
- **Lyria 3.5 / Lyria 3 Clip:** flagship/clip music generation for
  score stems (`score_arrange_dynamic` inputs), replacing bridge-only
  music prompts where licensed terms allow.
- **Gemini 4 / 3.8 multimodal reasoners:** script breakdown, shot-table
  planning, storyboard panel breakdown, QC vision review (frame grabs
  scored against sheet/plate references) — the director layer above
  the render lanes.

### 15.5 Versus Higgsfield MCP

Higgsfield's MCP aggregates 35+ frontier models (its homepage lists
Seedance 2.5, Nano Banana 3, its own Genjutsu/Happy Wan) behind cinematic
camera controls, character consistency features, and an agentic engine,
with polished UI. Where it is ahead today: preset/camera-pack maturity
and UX polish. Where direct Vertex access wins: same frontier models
(Omni Flash 1.2, Veo 3.1, Nano Banana 3/Pro, Gemini 3.8 TTS replication)
with no middleman limits, plus laws Higgsfield does not enforce —
consent-gated voice casting, verbatim geo-locks, world bible, budget
ledger with reconciliation, stem-based assembly, OTIO/EDL export,
plain-file auditability. v3 closes the preset gap by shipping a
camera-move template library (licensed OSS data where suitable) compiled
into the §15.1 prompt recipe. Claim discipline: v3 is "more powerful"
only when those departments are built and measured; until then the
honest statement is "stronger models + stronger laws, UX still catching up."

### 15.6 Flow routes (official API vs UI bridge)

Google Flow (flow.google) has no public developer API in the official
docs (checked 2026-12-12): generations are exposed through the Flow
product UI on subscription credits. The same underlying models are
available officially through the Gemini API (Omni Flash) and Vertex AI
(GA Veo 3.1, Nano Banana image models) on API billing. Subscription
credits and API billing are separate pools and are not interchangeable.

v3 therefore supports Flow through two honest lanes:

1. **`vertex` / `gemini` lanes (primary):** the official APIs above.
   Server-side, stable contracts, seed/async/GCS delivery. This is the
   production path already specified in §15.1–15.3.
2. **`flow-bridge` lane (optional, isolated):** the v1 Chrome extension
   pattern carried forward — a job queue on loopback; the extension
   injects the compiled prompt into the operator's own logged-in Flow
   session, attempts model/aspect selection and submit, watches the DOM
   for new media, and captures the artifact (or accepts a manual upload
   fallback) with the same verification as every other lane (size,
   magic bytes, ffprobe). Targets: `flow_sheet`, `flow_plate`,
   `flow_staging`, `flow_storyboard`, `flow_video`. Known fragility:
   Flow DOM/selector changes, session expiry, manual steps when
   selectors miss, and Google account/ToS risk if automated at scale —
   the operator enables this lane knowingly, per project, and it is
   never a core dependency.

Not built: production dependence on Flow's undocumented internal web
endpoints (session-cookie calls copied from the web app). They are
unstable, unsupported, and account-threatening; research-probing them
does not change that verdict. If Google ships a public Flow API, it is
added as a third lane behind the same contract.

## 16. Accepted niche, style bible, and highest-quality pipeline

Evidence (2026-12-12): the MCP repo's research bibles
(`docs/research/dark_mythological_master_bible.md`,
`youtube_viral_screenplay_playbook.md`, built from a live YouTube audit
of 10M–102M-view AI films) and the staged productions in
`C:\Users\hp\Documents\PROJECTS\Frontier_Studio` (`film_last_deal`,
`film_paper_boats` — locked descriptors, geo-blocks, sheets/plates,
shots, ledger).

### 16.1 The accepted niche

**Photorealistic Dark Mythological Procedural Thriller** ("The Forbidden
World" / *The Black Accord* universe) for 16–20 minute YouTube flagships
plus 3–5 feeder 9:16 Shorts per film. DNA: human caught inside a
dangerous nonhuman civilization governed by hidden enforceable rules
(Institution · Treaty · Enforcement · Biology · Resource · Jurisdiction
· Leverage · Price). Creature = click, civilization = immersion, rules =
suspense, exploiting the rules = payoff. Flagship pilots already
scored in-repo: *THE BLACK ACCORD* (9.4/10), *THE GOD THAT ASKED TO DIE*
(9.2), *THE PRISONER'S FOREST* (8.8).

The two Frontier_Studio films are the pipeline's proof profiles in the
same craft DNA — photoreal cinematic realism, motivated light, locked
geography: *The Last Deal* (noir drama, tungsten key vs cold blue fill,
35mm language) and *Paper Boats* (warm-memory two-look drama). v3 ships
style profiles, not one fixed look: `dark_mythic_flagship` (default for
the accepted niche), `noir_drama`, `warm_memory` — each a locked style
asset with palette, light law, lens set, and prompt hygiene rules.

### 16.2 Optical and lighting law (anti-slop)

- *Sicario × Dune* law: overcast chalk daylight / directional stone
  skylight (5600K) carving silhouettes against ink alcoves, ~8:1
  contrast — but shadows stay legible at 150px mobile size (no crushed
  near-black mud; luminance floor checked on plates).
- Locked palette: Obsidian Slate `#0D0F12`, Weathered Limestone
  `#9B978C`, Oxidized Bronze `#8C6B3F`, Parchment/Bone `#D6CEBE`, one
  anomaly accent ≤5% of frame. No teal-orange mud, no neon fog soup.
- Prompt hygiene: clean sensor language ("35mm anamorphic capture, raw
  limestone porosity, damp textures, skin pores, zero cross-hatching");
  banned-token list (`8K masterpiece Unreal glowing runes`) enforced at
  prompt compile — these tokens cause texture artifacts under motion.
- Lenses by job: 24mm geography/scale, 35mm interiors, 50mm procedure,
  85mm pressure (eyes, hands, seals, contact).
- Creature law: functional anatomy (asymmetric scarring, osteoderms
  parting around hardware), recessed corneal-lens eyes reflecting sky
  (never LED glow), moisture/subsurface discipline, weight-shift
  locomotion, zero cartoon roars — calm administrative baritone.

### 16.3 Multishot grammar (edited, never one prompt)

- One physical mechanical action per clip, 3–5s, real-time speed.
  Slow-motion brawls banned (interpolation smearing).
- Coverage pattern per beat: Wide geography (24mm positions/blockade)
  → Medium procedure (50mm latch/parry/handle trajectory) → Close
  contact (85mm impact + displacement) → Reaction (involuntary recoil).
- Stillness is the shock tool: 0.8s held eye reaction, vacuum-silence
  drops, 35Hz sub resonance — not slow motion.
- Google-documented consistency practice adopted mechanically:
  character description block copied **verbatim unchanged** into every
  prompt (our descriptors are files — compile enforces this), same
  `seed` per sequence, image-to-video prompts describe **motion only**
  (camera + subject + environment animation) because the locked
  first frame already carries subject/scene/light, dialogue written
  with a colon and no quotation marks, each short clip = single scene.

### 16.4 Retention and packaging law (the millions-of-views half)

Quality gets watched; packaging gets clicked. Both are engineered:

- 70/30 action-to-dialogue; 0:00–0:30 cold open in 5 micro-beats
  (impossible image → operational context → violated expectation →
  weaponized line → irreversible action; zero logos/narrator).
- 18-minute pressure map (geography → first rule → title event →
  conflict → objective flip → constrained operation → unavoidable
  price → recontextualizing leverage → larger surviving world).
- Title law: recognizable human + extraordinary encounter + impossible
  outcome, zero invented lore words. Thumbnail law: dedicated 16:9
  shoot (never a grabbed 2.39:1 frame), max 2 subjects, ≥50%
  figure-ground luminance delta, one saturated contradiction object,
  zero reaction faces/arrows/collage, story in left 75%/upper 80%
  (timestamp-safe), passes the 150px test.
- Anti-slop QC checklist as measurable gates: contact physics per clip,
  counting/continuity math ledger (props, cast, chains — the
  "three falcons" failure class), voice-language lock per character,
  texture artifact scan, upscale check. Comments on rival channels are
  the test suite: every recurring complaint becomes a shot-table rule.
- Series compounding: flagship universe with surviving world state,
  feeder Shorts cut natively 9:16 from beats designed for vertical,
  MULTISUB localization from aligned transcripts.

Honesty clause: no pipeline guarantees views. This pipeline maximizes
hit probability — engineered hooks, retention beats, packaging, and a
publish→measure→iterate loop (CTR, retention curves, thumbnail/title
A/B) that compounds across a series. v3 supports the loop with
per-film packaging assets and metrics notes; it does not promise
outcomes.

## 17. Character design system upgrade (audit of Frontier_Studio cast, 2026-12-12)

Audited live: five staged characters (Elias Voss, Daniel Voss, Maya, the
Boy, the Mother) — descriptor/voice/acting files read, sheet images
viewed. Verdict: the writing is film-grade (one-to-two-line identity,
actable behaviour, distinctive voice) and the Gemini-3-Pro-Image sheets
match their descriptors faithfully under the headless-turnaround law.
The weakness is depth for series scale:

- Descriptors are single lines (~200 chars); no `biological_markers.json`
  on any staged character (iris, bone structure, signature marks,
  build/height) although v1's store already supports it.
- Sheets are one 3-panel image: no expression range, no profile view,
  no hands insert (several characters are defined by their hands),
  no full-body height reference, no cross-character scale calibration.
- Voice blocks are one line — no pitch/register/pace/accent structure
  usable for casting or clone reference selection.
- Approved sheets are overwritten in place; no version history or lock
  pointer, so identity can silently drift between productions.

Upgrade (Character Bible v2, mandatory for hero cast):

1. **DNA record:** `biological_markers.json` required at register for
   hero characters — iris hex, bone structure, signature marks,
   asymmetries, build + height (cm), hair system, skin texture notes.
   Backfilled from approved sheets and human-confirmed.
2. **Sheet pack v2** (versioned, never overwritten; `sheets/locked.json`
   points at the approved version): face identity close-up, expression
   range strip derived from `acting.md`, full-body front/back/profile
   with cm ruler, hands insert for signature gestures, wardrobe layers
   front/back with weathering states. Nano Banana 3 renders with the
   locked sheet attached as reference for multi-turn consistency;
   Pro lane for labelled/ruler sheets. Human lock after vision-QC
   scoring against the descriptor (contradictions listed, not vibes).
3. **Scale discipline:** per-film height-chart plate (whole cast,
   measured) generated from packs; `size_ref` enforced in staging and
   storyboard so relative heights survive every camera setup.
4. **Wardrobe/prop state ledger:** per-sequence costume state tokens on
   shots; prop counts and states tracked like geo (the anti-"three
   falcons, two returned" counting law) and validated by shot table.
5. **Structured voice block:** register/pitch, pace, accent/dialect,
   breath/laugh signature, sounding age — feeds Voice Lab §6.6
   (60s reference selection, audition lines built from acting beats,
   Gemini replication + VPS lanes, embedding consistency scoring).
   The five staged characters are the migration test set.
6. **Creature path:** parent-DNA inheritance, anatomy profile,
   locomotion rig, collar/harness integration points, ocular spec —
   silhouette-first elevation sheets before any surface detail, per
   §16.2 creature law.
7. **Drift alarms:** face-embedding distance of every new sheet,
   staging composite, and storyboard panel against the locked pack;
   breaches flag for human re-lock, never auto-accept.

## 18. Correction record — niche, grand plan, and sheet QC (2026-12-12)

Supersedes the framing of §16.1 and §17 where they conflict. Trigger:
operator audit found this section wrong in three ways.

**18.1 Corrected accepted niche.** Not "procedural treaty thriller" as
the center. The staged productions define it: *The Heart of the
Colossus* (exiled smith must save a dying 60-foot titan god),
*Snow Wyrm* ("She Hid a Baby Dragon in Winter Snow. Then the King
Found Its Tracks" — widow + dragon child + royal hunters), and the
*Black Accord* pilots share one core: **an emotional human ↔ creature
bond under mortal threat, at monumental scale disparity, in photoreal
prestige-mythic dress, packaged as a YouTube full movie.** Treaty/
procedural rules are one story engine inside that niche (Black Accord),
not the niche itself. Viral telemetry agrees: the 10M–102M-view titles
are creature-bond stories (mother/monster, dragon birth, last king),
packaged as full movies. Style law therefore centers attachment +
scale contrast: small human vs vast creature/world, warm interior
sanctuary vs hostile institutional exterior, the creature's vulnerability
or majesty as the thumbnail subject.

**18.2 Sheet-generation failure, measured.** All three Heart of the
Colossus character sheets (`char_colossus`, `char_corvus`, `char_malic`)
are black frames (mean luminance 9.4/255, 0% pixels >40) containing
only a header strip — saved as canonical identity with no content QC.
The Frontier_Studio and Snow Wyrm sheets are valid catalogue
turnarounds (luminance 133–172) and Ember/King are strong designs, but
catalogue presentation is not grand character design: flat grey
backgrounds, generic model faces, cropped bodies, flawed hands
(Maya's clenched floating hands), no scale, costume, or world context.
Rules, effective immediately in v3 and backported as gates:

- **Content QC hard gate:** every generated/attached image must pass
  luminance histogram, non-black fraction, dimensions, and
  subject-presence checks (face/creature detection or embedding
  distance to descriptor references). Black or near-black frames are
  refused at write time — no exceptions, no manual override without a
  recorded reason. This single gate would have caught the Colossus
  failure at generation.
- **Catalogue ≠ grandeur:** sheets prove identity only. Grandeur is
  proven in staged keyframes (character at world scale, motivated
  light, costume in use) and the dedicated thumbnail shoot. A
  character is not "locked" until a staged plate passes the same QC.

**18.3 The grand plan already in this folder — v3 aligns to it.**
The canonical targets are `docs/superpowers/specs/2026-11-22-
production-pipeline-design.md` (Frontier Studio v4) and
`docs/superpowers/plans/2026-11-25-lumina-canvas-clone-and-topnotch-
upgrade.md`, under the 2026-11-24 master plan's purge-all-placeholders
law. v3 adopts them explicitly:

- **Dual-Anchor Dossier (v4 Subsystem 1):** sheet + `voice_sample.wav`
  (30–60s clean) + bio markers locked together; dialogue resolves the
  anchor automatically. (§6.6 already implements; remains law.)
- **Biological Multi-Age Inheritance (v4 Subsystem 2):** first-class
  entity lineage — `parent_dna` invariants (iris hex, bone structure,
  signature marks, ancestry) propagate across baby → kid → adult
  variants while cranial proportion, texture, and stature transform.
  This is core to the creature-bond niche (dragon child growing up),
  not an edge case. Generational math (counts, ages, scale) joins the
  prop/cast continuity ledger.
- **Dynamic Music Supervision (v4 Subsystem 3):** score states
  (`felt_whisper`, `creeping_dread`, `epic_swell`, `vacuum_silence`)
  on a shot timeline, sidechain spectral ducking (1–4kHz, −14dB/80ms
  under dialogue), EBU R128 master. Lyria lanes (§15.4) replace
  bridge-only music where licensed.
- **Lumina Canvas OS as primary UI (2026-11-25 plan):** infinite
  node-graph workspace (typed edges IMAGE/VIDEO/AUDIO/PROMPT/
  GEO_LOCK/VOICE_ANCHOR), 3D Director's Desk, agent drawer, unified
  NLE + clip studio, version milestones, billing telemetry — every
  node executes real MCP tools against real files/ledger, honest
  dry-run when unpaid. The simple pane UI is demoted to a fallback
  view of the same graph.
- **Theatrical output (v4 Subsystem 5):** 4K 24fps master, −23 LUFS
  EBU broadcast / −14 LUFS streaming targets, 0.3s J/L cuts, Kodak
  grain/2.39:1 finish, VLM critic QC gate before export claims.
- **Purge law (2026-11-24 master plan):** no placeholder fallbacks,
  fake completions, or stub tools presented as working — anywhere,
  including sheet generation (§18.2 is this law applied to images).
