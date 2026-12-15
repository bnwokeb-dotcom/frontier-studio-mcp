# Qoder Build Prompt — ToolzHub Creative OS (AdLab × Frontier Studio)

Copy everything below the line to Qoder. It is self-contained: Qoder should
read the referenced folders itself before writing code.

---

You are building **ToolzHub Creative OS** — one platform at toolzhub.cc with two modes on a shared canvas: **AD mode** (premium UGC ads, the existing AdLab product) and **FILM mode** (Frontier Studio premium longform). Ads fund the platform; film is the premium differentiator. Do not build two separate systems.

## Read these first (in order)

1. `C:\Users\hp\Documents\PROJECTS\frontier-studio-mcp\docs\TOOLZHUB_PLATFORM.md` — the unification architecture (already decided; implement it, don't re-decide)
2. `...\docs\superpowers\specs\2026-12-12-frontier-studio-v3-design.md` — §§15–18 especially (Vertex capability map, accepted niche = photoreal creature-bond prestige-mythic full movies, correction record)
3. `...\docs\superpowers\plans\2026-12-13-soulful-film-slice-first-plan.md` — slice-first sequencing and soul gates
4. `...\docs\research\BEST_PRACTICES_2026-12-14.md` — prompt/TTS/image best practices from official docs
5. `...\docs\research\youtube_viral_screenplay_playbook.md` + `dark_mythological_master_bible.md` — niche telemetry and optical law

## Territory map (inspect before coding)

- **Frontier MCP engine (the control plane):** `C:\Users\hp\Documents\PROJECTS\frontier-studio-mcp\`
  - `src/tools/` — MCP tools by department (registry, image, video, audio, storyboard, continuity, editor, staging, clipping). 55 tools.
  - `src/lanes/` — provider lanes behind interfaces: `vultr.ts` (MiniMax H3, live), `omni_video.ts` (Gemini Omni 1.2 Interactions API, ADC OAuth, 720p lock), `gemini.ts` (image lane, model-selectable incl. Nano Banana 3 params: background/thinking/pricing), `gemini_tts.ts` (Gemini 3.8 TTS), `audio.ts` (legacy Google/ElevenLabs TTS), `vertex_video.ts` (Veo predictLongRunning), `adc.ts` (authorized_user token exchange)
  - `src/dialogue/` — quality gates: `scan.ts` (AI-phrase/kill-list scanner), `table_read.ts` (duration-fit planning)
  - `src/storyboard/story_packet.ts` — highest-story-mode packet builder (dramatic-question law, beat functions, motion maps, first/last prompts)
  - `src/prompt/render_compile.ts` — anatomy prompt compiler (verbatim descriptors, seed, motion channels, banned-token scrub)
  - `src/media/content_qc.ts` — image content gate (refuses black/uniform frames)
  - `src/store/` — film/asset/shot/sequence stores; `dialogue_dna.ts` (voiceprint schema), `asset.ts` (completeness law, content gate at attach)
  - `src/continuity/intelligence.ts` — shot-table validation incl. dialogue kill-list gate
  - `skills/grand-dialogue/` — dialogue skill draft + RED/GREEN eval corpus (`evals/`)
  - Tests: `test/` (**425+ passing — keep them green**), build: `npm run build` (strict TS)
- **Lean core reference:** `C:\Users\hp\Documents\PROJECTS\frontier-studio-v2\` (single-service pattern, BYOM lane contract — reuse patterns, not wholesale)
- **Staged films (ground truth data):**
  - `...\frontier-studio-mcp\studio_data\films\film_snow_wyrm_test\` — the proof film: origination.md, storyboards/seq01_story_packet.json, shots sc01-shot01..08 (all kept takes, assembled 44s rough cut), refs/ (sheets, staged frames), DialogueDNA on all cast
  - `...\studio_data\films\film_heart_of_colossus\` — prestige-mythic titan film (note: its character sheets are black frames — the content-QC gate exists because of this; regenerate, don't copy)
  - `C:\Users\hp\Documents\PROJECTS\Frontier_Studio\films\` — film_last_deal + film_paper_boats (intimate-drama proof profiles)
- **AdLab live system (generation plane):**
  - Site: https://adlab-site-419066769937.us-east1.run.app — read its HTML/JS source: the demo flow calls `POST https://generate-419066769937.us-east1.run.app/v1/image` with a public rate-limited demo bearer key embedded in the page JS (read it from the page source at runtime; do NOT hardcode or print production keys). Response: `{image (data URL), model, bytes, ms}`. Verified live: NB3 generated a 742KB staged frame in 10.6s.
  - Generate API runs on Cloud Run as SA `sa-adlab-api@toolzhub-studio` (roles: aiplatform.user, storage.objectAdmin), project **toolzhub-studio** — this is THE billing project for everything. Models advertised: Gemini 4 family, Nano Banana 3/Pro, Omni 1.2, Lyria 3.5, Veo.
  - GCS: `gs://adlab-render-jobs` (job queue + worker scripts in `bin/`)
- **Blender previz:** `C:\Users\hp\Desktop\AdLab-Blender-Colab\` — Colab worker + `camera_rig.py` (parametric camera moves, per-frame camera.json). Known flaws are documented in its START-HERE.txt (broken `claim()`, hardcoded 1080×1920) — fix/parameterize, don't adopt blindly. Role: previz only (camera/blocking authority), never final render.
- **Dominion (quarry only):** `C:\Users\hp\Documents\PROJECTS\Dominion_Studio\` — documentary-shaped, bloated, NOT production-ready. Mine only: dialogue kill-list patterns, idiolect schema fields, performance-score fields, aura core (want/cost/restraint), gauntlet blind-review method. Reject its narration architecture, canon bureaucracy, and stage-gate paperwork.

## Locked decisions (do not relitigate)

1. **Generation stack:** Nano Banana 3 (images) + Gemini Omni Flash 1.2 at **720p** (video) + Gemini TTS voice samples (audio). Veo = premium only. Vultr H3 = existing volume/previs lane, already integrated.
2. **One billing project:** `toolzhub-studio` everywhere (.env GCP_PROJECT_ID, Cloud Run SA, Colab quota, buckets). Retire project sprawl.
3. **Backend topology:** Cloud Run Generate API = generation plane (Vertex, SA ADC). VPS = render/assembly plane (FFmpeg, Blender previz workers, MCP host) — persistent, file-based handoffs via GCS. Colab = overflow GPU only. MCP server = control plane (lanes, QC gates, ledger) for BOTH modes.
4. **Canvas:** Lumina-style node graph (typed edges IMAGE/VIDEO/AUDIO/PROMPT/GEO_LOCK/VOICE_ANCHOR), file-backed graph store per workspace. Every node executes a real MCP tool — no mock buttons, no fake media, ever (purge law).
5. **Money law:** budget reserve → reconcile to actual → refund dead jobs once. No spend without `STUDIO_LIVE=1` + budget + key. Cheap-first: $0 checks (catalog/list calls) before any generation; smallest tier that proves the point.
6. **Secrets:** `.env` (gitignored) or Secret Manager only. Never print keys in logs/chat/commits. Demo key stays isolated (it is public-by-design, rate-limited; production keys never in browser code).
7. **Quality laws already in code — reuse, don't reinvent:** verbatim descriptors + per-sequence seed; motion-only I2V prompts; no quotation marks in video speech; no-model-prose dialogue gate; content-QC on every image; verdict-aware take resolution; consent-gated voice cloning (60s reference + verbatim consent recording).

## Build order

1. **Map the Generate API fully** ($0 probes): confirm `/v1/image` contract (params: prompt, aspect, size?), discover video/voice endpoints if exposed (try OPTIONS/docs paths from the site JS; the site advertises Omni 1.2 + Veo + Lyria). Document the contract in `docs/GENERATE_API.md` inside this repo.
2. **Wire AdLab generation into our lanes:** image lane primary = Generate API NB3 (fallback: direct Gemini API key lane already in `src/lanes/gemini.ts`); video lane = Omni via Generate API if exposed, else direct Vertex ADC (`src/lanes/omni_video.ts` already implements Interactions API with authorized_user ADC). Ledger attribution per workspace (ad vs film) from day one.
3. **Canvas shell v1:** node graph over real project files (film: story packet JSON + shots; ad: product/hook/variant records in GCS). Executing a node calls the existing MCP tool. Persist graph JSON per workspace in GCS.
4. **AD mode hardening:** fix/parameterize the Blender worker (parameterize resolution/aspect/fps/target from shot records; fix `claim()` or drop it for single-worker + done.json; encode previz MP4). Feed previz as reference video into H3/Omni lanes.
5. **FILM mode on toolzhub.cc:** publish Snow seq01 as proof reel (rough_cut.mp4 + story packet + ledger summary), then expansion shots 09+ toward the honest 8-minute proof.
6. **Verify like it matters:** `npm run build` + full test suite green after every task; $0 doctor checks (catalog/list) before any billed call; masked-secret handling in all logs.

## Acceptance criteria

- One workspace creates an ad (product → hooks → NB3 image → Omni/Veo 8s video) AND a film sequence (bible → dialogue gate → story packet → renders → assembled cut) through the same canvas/backend, with ledger lines for every billed call
- All pre-existing tests still pass; new code ships with failing-first tests
- Zero secrets in git history (`git log -p | grep` your new key formats clean)
- toolzhub.cc serves the unified front door (AdLab landing becomes AD mode; FILM mode visible as premium tier)

## Environment notes

- Windows, PowerShell: use `npm.cmd` / `npx.cmd` (ps1 scripts are execution-policy blocked)
- Node 24, Python 3.13 (venv at `C:\Users\hp\Documents\PROJECTS\googleflow_mcp\.venv\Scripts\python.exe` has google-auth)
- `.env` lives in the repo root (gitignored): keys are read from process env by `loadConfig()` — hydrate from `.env` in scripts, never print values
- VPS access details will be supplied via environment by the operator — never ask for passwords/tokens in chat; use key files / ADC files on disk
