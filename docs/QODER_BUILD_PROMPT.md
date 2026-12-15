# Qoder Build Prompt v2 — ToolzHub Creative OS (mistake-proofed)

Copy everything below the line to Qoder. v2 supersedes v1 (`299ad22`):
it adds the mistakes ledger from live operation so Qoder does not
re-pay tuition already paid.

---

You are building **ToolzHub Creative OS** — one platform at toolzhub.cc with two modes on a shared canvas: **AD mode** (premium UGC ads, existing AdLab product) and **FILM mode** (Frontier Studio premium longform). Ads fund the platform; film is the premium differentiator. One backend, one billing project, one canvas. Do not build two systems.

## 0. First move: verify, don't assume

Run `npm run build` + full test suite in `frontier-studio-mcp` and record the baseline (expect build clean, 425+ tests passing, 2 live-smoke skips). Any failure you inherit is yours to either fix or explicitly carry — never silently extend a red suite. Then read, in order:

1. `docs\TOOLZHUB_PLATFORM.md` (unification architecture — decided, implement it)
2. `docs\superpowers\specs\2026-12-12-frontier-studio-v3-design.md` §§15–18 (Vertex map, niche = photoreal creature-bond prestige-mythic full movies, correction record)
3. `docs\superpowers\plans\2026-12-13-soulful-film-slice-first-plan.md` (slice-first sequence, soul gates)
4. `docs\research\BEST_PRACTICES_2026-12-14.md` (official-doc best practices + gap table)
5. `docs\research\youtube_viral_screenplay_playbook.md` + `dark_mythological_master_bible.md` (niche telemetry + optical law)
6. `.devils-advocate\logs\check-1-critique-2026-12-13-0015.md` and `check-2-critique-2026-12-13-addendum.md` (adversarial grades — believe their evidence sections)

## Territory map

- **Frontier MCP (control plane):** `C:\Users\hp\Documents\PROJECTS\frontier-studio-mcp\`
  - `src\tools\` 55 tools: registry, image, video, audio, storyboard (+`storyboard_packet`), continuity (shot-table validate incl. dialogue gate), editor (assemble/grade/lipsync/export/clipping), staging, clipping, flow_prompts.  Drives the whole film pipeline; AdLab ads reuse the same lanes.
  - `src\lanes\` — `vultr.ts` (MiniMax H3, live-proven), `omni_video.ts` (Omni 1.2 Interactions API, fixture-tested, ADC OAuth), `vertex_video.ts` (Veo predictLongRunning — note its default model/ratemay be stale; audit before use), `gemini.ts` (image lane, Pro default, NB3 via constructor model param + env `GEMINI_IMAGE_MODEL`), `gemini_tts.ts` (Gemini 3.8 TTS), `audio.ts` (legacy Cloud TTS + ElevenLabs), `adc.ts` (authorized_user token exchange)
  - `src\dialogue\` — `scan.ts` (kill-list scanner), `table_read.ts` (fit planning)
  - `src\storyboard\story_packet.ts`, `src\prompt\render_compile.ts` (anatomy compiler: verbatim descriptors, per-sequence seed, motion channels, banned-token scrub), `src\media\content_qc.ts` (black/uniform frame gate)
  - `src\store\` — `asset.ts` (completeness law + content gate at attach), `dialogue_dna.ts`, `shot.ts`, `film.ts`, `jobs.ts` (lane union includes `omni`)
  - `skills\grand-dialogue\` — skill draft + eval corpus with iteration-1 grading (contamination noted: DNA was in-prompt)
  - Live proof on disk: `studio_data\films\film_snow_wyrm_test\` (origination.md, storyboards/seq01_story_packet.json, shots 01–08 all kept takes, renders/rough_cut.mp4 44s, refs/ incl. shot01_staged.png + shot04_staged.png, DialogueDNA on cast)
- **Lean core reference:** `C:\Users\hp\Documents\PROJECTS\frontier-studio-v2\` (patterns only)
- **Other staged films:** `C:\Users\hp\Documents\PROJECTS\Frontier_Studio\films\` (film_last_deal, film_paper_boats — intimate-drama proofs); `studio_data\films\film_heart_of_colossus\` (WARNING: its 3 character sheets are identical black frames — regenerate through the content gate, never copy)
- **AdLab live system (generation plane):** site https://adlab-site-419066769937.us-east1.run.app (read its JS: demo calls `POST https://generate-419066769937.us-east1.run.app/v1/image`, public rate-limited demo bearer key embedded in page source — read it from the page at runtime, never hardcode production keys in browser code). Generate API runs as SA `sa-adlab-api@toolzhub-studio` (aiplatform.user + storage.objectAdmin). Verified live: NB3 staged frame generated in 10.6s. GCS: `gs://adlab-render-jobs`.
- **Blender previz:** `C:\Users\hp\Desktop\AdLab-Blender-Colab\` (worker + camera_rig.py). Read its START-HERE.txt flaw list first (broken `claim()`, hardcoded 1080×1920). VPS has **no GPU** (operator-confirmed): Blender previz runs on **Colab T4** via the GCS queue, file-based handoff (previz MP4 + camera.json → bucket → MCP pulls as reference conditioning). Fix claim/parameterize resolution-aspect-fps-target from shot records/encode MP4 before production use. Never final-render in Blender.
- **Dominion (quarry only):** `C:\Users\hp\Documents\PROJECTS\Dominion_Studio\` — documentary-shaped, not production-ready. Mine only: kill-list patterns, idiolect/performance-score fields, aura core, blind-review method. Reject narration architecture and gate bureaucracy.

## Locked decisions

1. **Stack:** Nano Banana 3 (images) + Omni Flash 1.2 **720p** (video) + Gemini TTS voice samples (audio). Veo = premium only. Vultr H3 = volume/previs lane (live-proven).
2. **One billing project:** `toolzhub-studio` everywhere (.env GCP_PROJECT_ID, Cloud Run SA, Colab quota, buckets). Project sprawl caused real failures — see ledger below.
3. **Topology:** Cloud Run Generate API = generation plane (Vertex via SA). VPS = MCP host + webapp + FFmpeg assembly (CPU fine, $0 marginal credit). Colab T4 = Blender previz only. GCS = storage/queues. toolzhub.cc via Cloudflare (DNS already there) → Cloud Run domain mapping for webapp; `mcp.toolzhub.cc` via Cloudflare Tunnel to VPS MCP.
4. **Canvas:** Lumina-style node graph, typed edges, file-backed per workspace. Every node executes a real MCP tool. No mock buttons, no fake media (purge law).
5. **Money law:** reserve → reconcile → refund once. $0 checks (catalog/list) before any generation. Smallest tier that proves the point. Total live-proof spend needs operator go-ahead per stage.

## Mistakes ledger — paid tuition, do not repeat

1. **Project sprawl:** three projects appeared (toolzhub-studio, toolzhub-fc7f0, project-bdac…) causing contradictory 403s ("billing not enabled" vs "API not enabled"). Pick toolzhub-studio; verify with a $0 models-list call after every change.
2. **API key vs OAuth confusion:** Vertex rejects API keys (401) — ADC OAuth only. Gemini API keys are `x-goog-api-key`/`?key=` — a Bearer test on an API key proves nothing (we wasted a cycle; AQ-format keys are API keys, not Bearer tokens). Test each credential the way its endpoint expects.
3. **Secrets in chat are burned:** keys/tokens pasted anywhere get rotated. Keys live in `.env` (gitignored) or Secret Manager; scripts hydrate env without printing values; doctor reports presence, never values.
4. **Prepaid ≠ billing link:** AI Studio prepaid depletion (402) and GCP billing-link absence (403) are different blockers with different fixes. Read the error body before acting.
5. **Black sheets shipped as identity:** canonical character sheets were identical black frames accepted by magic-byte/dimension checks. Content-QC gate now exists (`asset.ts` attach) — never bypass it; regenerate the Colossus cast through it.
6. **Assembler ignored verdicts:** latest-completed beat kept. Fixed (kept → non-rejected → any, both resolvers) — keep that order anywhere take selection appears.
7. **Framing disobedience:** video models widen specced framings and invent props (shot04 balance-pans, ×3 flicker at 85mm macro). Defenses: staged first frames + strict_staging, widen macro specs to 50mm, vision critic (to build) rejecting subject-absent takes.
8. **Dialogue mottoes:** prestige register collapses into trailer aphorisms. Defenses shipped: DNA banish + scanner gate + table-read fit + blind-separation evals. Keep lines tactic-tagged; one earned quotable per scene max.
9. **Takes bookkeeping:** job verdicts live in `jobs.json`; shot-record `takes[]` is not populated by the render path. Either populate it at download or document jobs.json as authoritative — pick one, test it, no silent divergence.
10. **Windows shell:** `npm.cmd`/`npx.cmd` only (ps1 blocked). Node stdout from ffmpeg is binary — always `encoding:'buffer'` for pixel reads (NaN stats once silently passed everything).

## MCP readiness verdict (baseline for your upgrade work)

Good to go for slice production: 55 tools, build clean, full suite green, live-proven on Snow seq01 (8/8 kept, assembled, loudness −14.69 LUFS measured) and AdLab NB3 endpoint. Not yet most-capable: Omni lane is fixture-tested but **not live-verified** (Agent Platform enablement on toolzhub-studio pending operator); NB3 params exist but the default image model is still Pro; Gemini TTS lane exists but voice enrollment/audition tooling and speaker-consistency scoring are unbuilt; vision critic (Task 10) unbuilt; captions lane unbuilt; takes[] population gap (#9 above).

## Your build order

1. **Baseline + doctor:** build/tests recorded; $0 credential checks (Vertex models list via ADC on toolzhub-studio, Gemini models via .env key) — record honestly, fix only what's broken in code.
2. **Live-proof the locked stack at minimum spend** (operator go-ahead per stage): NB3 1K image (~$0.034), Omni 3s 360p (~$0.07) once Agent Platform returns 200. Wire Generate API `/v1/image` as the image lane primary if its contract holds; document contract in `docs/GENERATE_API.md`.
3. **Vision critic (Task 10):** sampled frames per take judged against locked refs/descriptor (subject presence, identity drift, hands, invented props) — fixture-tested, wired into download verdicts without breaking the kept-preference assembler fix.
4. **Voice Lab completion:** enroll (60s ref + consent capture artifacts), audition rendering, casting lock → `voice_...` IDs in profiles; speaker-consistency scoring per stem (embedding sidecar on VPS or Gemini embedding).
5. **Captions lane:** Gemini Transcribe 1 or WhisperX sidecar; SRT sidecar from aligned dialogue timings; verify against table-read estimates.
6. **Canvas shell v1 + toolzhub.cc:** node graph over real files (film story-packet JSON; ad product/hook records in GCS), MCP-backed execution, domain mapping + Tunnel for MCP.
7. **Blender previz fixes** (Colab worker): claim(), parameterize from shot records, encode MP4; ingest previz as reference video in H3/Omni lanes.
8. **Slice completion:** expansion shots 09+ toward honest 8-min proof, tiered spend per ledger, grade + export verification, thumbnail A/B, publish + retention measurement, Critique Check #3.

## Acceptance criteria

- Ad workspace AND film workspace both complete bible/product→export through the same canvas/backend with ledger lines per billed call
- Per-stage live proofs itemized with actual costs; zero unbudgeted spend; zero secrets in git (`git log -p` scan clean for key formats)
- Full suite + build green after every task; new code TDD (failing test watched first)
- toolzhub.cc serves unified front door; Snow proof reel published on it

## Environment notes

- Windows, PowerShell: use `npm.cmd` / `npx.cmd` (ps1 scripts are execution-policy blocked)
- Node 24, Python 3.13 (venv at `C:\Users\hp\Documents\PROJECTS\googleflow_mcp\.venv\Scripts\python.exe` has google-auth)
- `.env` lives in the repo root (gitignored): keys are read from process env by `loadConfig()` — hydrate from `.env` in scripts, never print values
- VPS access details will be supplied via environment by the operator — never ask for passwords/tokens in chat; use key files / ADC files on disk
