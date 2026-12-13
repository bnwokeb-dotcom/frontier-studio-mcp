# Soulful Film — Slice-First Improvement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce one publishable, memorable film slice (Snow Wyrm, honest runtime) with soul — authored world rule, characters with want/cost/restraint, conversational dialogue no model could mistake for another character's, and measured retention — then compound into a series.

**Architecture:** Slice-first per independent Critique Check #2: freeze new engine/UI building; prove one film bible→export on existing lanes (Vultr/local/import + Vertex via ADC), using newly gated craft systems (origination gate, DialogueDNA + scanner + table-read, sheet packs, content QC already shipped, render compiler already shipped). Omni lane, canvas OS, and remaining engine tasks resume only after the slice's retention curve exists.

**Tech Stack:** TypeScript strict, Vitest, FFmpeg/ffprobe, MCP tool surface (existing), Vertex/Gemini via ADC, Vultr H3 lane, skill eval harness.

**Spec:** `docs/superpowers/specs/2026-12-12-frontier-studio-v3-design.md` (§16–§18 as corrected), `.devils-advocate/logs/check-1-critique-2026-12-13-0015.md`, `check-2-critique-2026-12-13-addendum.md`, `docs/superpowers/plans/2026-12-12-grand-dialogue-and-rendering-engine-plan.md` (Tasks 1–12, resequenced here)

## Required skills (superpowers + domain) and where each is used

| Skill | Role in this plan |
|---|---|
| `using-superpowers` | Dispatch discipline: invoke skills before action, process before implementation |
| `writing-plans` | This plan's structure, bite-sized tasks, self-review |
| `test-driven-development` | Every code task: RED → GREEN → REFACTOR, watched fail first |
| `subagent-driven-development` | Execution mode: fresh subagent per task, two-stage review between tasks |
| `verification-before-completion` | No completion claims without fresh command evidence (tests, build, ffprobe, loudness measurements) |
| `systematic-debugging` | Any QC/render/dialogue failure during the slice: root-cause before fixes |
| `critique` (devil's advocate) | Check #1/#2 already run; re-run after slice (Check #3) with tier-labelled independence |
| `screenwriter` | Scene drafting/doctoring in screenplay format; structure-before-dialogue diagnosis order |
| `storyteller` | Narrative architecture: spine, pressure map, ending residue |
| `cinematic-scene-designer` | Shot design, blocking, camera language per scene |
| `mythic-story-architect` (installed) | Dark-mythic origination: treaty/world rules, cold opens, episodic arcs |
| `mythic-cinematographer-dp` (installed) | Sicario×Dune lighting law, creature spec, one-action multishot grammar |
| `subtext-screenplay-writer` (installed, to be upgraded) | Dialogue drafting under the new DNA/scanner/table-read gates |
| `soundstage-post-supervisor` (installed) | Voice enrollment, acoustic match, score states, mastering |
| `youtube-thumbnail-packaging-director` (installed) | Title/thumbnail pairs at origination, 150px test, feeder Shorts |
| Dominion quarry (not skills to obey) | Dialogue kill list, blind separation, idiolect fields, performance scores, aura core, reference-pack/chain ideas — imported only as eval-tested fragments per triage |

## Global Constraints

- Slice-first freeze (Critique #2): no new lane/UI/canvas building until S6 proof; existing lanes only.
- Soul gates are pass/fail before spend: origination (S1), dialogue (S3), sheet lock (S2) — a failed gate stops the slice, it does not warn.
- Content QC hard gate (§18.2) on every image; black/uniform frames refused at write time (shipped Task 7).
- Verbatim descriptors + per-sequence seed; motion-only I2V prompts (shipped Task 8 compiler).
- Consent-gated voices; spoken lines require locked `voiceRef`; table-read heard before render.
- Ledger truth: reserve → reconcile → refund once; budgets sized from §15 pricing before any live run.
- No completion claims without fresh verification evidence; no view promises (measured retention only).

## S0 — Freeze and baseline (no new features)

- [ ] Record freeze in plan tracker; inventory Snow Wyrm assets vs §17 pack requirements (gap list: sheet packs exist for Elara/Ember/King in refs/ — verify content QC pass, version-lock them; dialogue currently 1 line; shots 3 draft)
- [ ] Run existing suites fresh (388+10 expected green after Tasks 7–8; TASKS 7–8 committed `24149f3`, `29447dd`), build clean, record outputs
- [ ] Verify live dependencies at $0: ADC token for Vertex (google-auth via existing credentials file), Vultr key presence in `.env` (doctor), FFmpeg version. Fresh Gemini key stored only in `.env`/Secret Manager if ever needed — never in chat or git

## S1 — Origination gate: creativity with a spine (storyteller + mythic-story-architect + packaging-director)

**Files:** Create `studio_data/films/film_snow_wyrm_test/origination.md` + `package_pairs.md`; Modify `film.json` (honest targetRuntimeMin)
**Soul criteria (all required):** (1) one authored world rule no competitor states (e.g. melted-snow tracking law with its counter-rule), (2) named person + desire + adaptive opponent + irreversible choice + cost landing on the named person, (3) signature image describable in one sentence, (4) pressure map segments mapped to planned sequences, (5) two tested title/thumbnail pairs (150px luminance-delta check on rendered thumbnails via Nano Banana Pro lane or bridge; loser killed before draft).

- [ ] Draft origination packet; adversarial read via fresh subagent (tier-labelled) — patch-or-kill per script-room contract
- [ ] Declare honest runtime: 8-minute proof target if budget < flagship math, labelled as proof; 16–20 min only with funded budget line
- [ ] Commit packet; human Fork-1 approval recorded in film.json (`origination_approved_at`)

## S2 — Character bible packs + voice casting (character-designer aura core + soundstage)

**Files:** Modify asset dirs (sheets/packs, `biological_markers.json`, `dialogue_dna` fields per Task 2 schema); Create `src/store/dialogue_dna.ts` + tests first (TDD from prior plan Task 2, unchanged)
**Soul criteria:** each principal carries WANT/cost/restraint + ≥2 aura generators (hands-that-know, refusal, delay, attention) + UNSPEAKABLE + world-anchored lexicon; sheet pack v2 (face, expressions from acting, full-body profile+scale, hands insert, wardrobe states) content-QC-passed and version-locked; voices: enroll 60s-class references, audition fixed lines, human pick locked in `voice_profile.json` with consistency score recorded.

- [ ] TDD DialogueDNA schema/store/compiler (prior plan Task 2 verbatim)
- [ ] Regenerate/verify packs through content gate; lock versions (`sheets/locked.json`)
- [ ] Enroll + audition Elara/King/Ember(vocalizations) — synthetic characters record synthetic-origin consent notes; publish `auditions/` + pick record
- [ ] Commit

## S3 — Dialogue rewrite under gates (screenwriter + subtext-screenplay-writer upgraded)

**Files:** Modify shot JSONs (dialogue fields gain `tactic`, `subtext`, performance-score refs); Create `src/dialogue/scan.ts` + tests (prior plan Task 4, seeded with distilled kill list); Create `skills/grand-dialogue/` eval corpus (prior plan Task 1 prompts + baseline report from existing corpus)
**Soul criteria:** earning test per conversation scene (pressure/asymmetry/irreversibility/coverage); blind separation ≤1 error on shuffled lines; zero motto/antithesis flags unsuppressed (max 1 earned quotable per scene); every line tactic-tagged; table-read (TTS through locked voices) listened to and revised once before picture lock.

- [ ] TDD scanner + validator fields (prior plan Task 4)
- [ ] Rewrite Snow Wyrm dialogue (target: conversation scenes carrying ≥40% runtime per audio architecture, rest wordless/narration-free picture beats)
- [ ] Table-read tool run; revision pass; human listen recorded
- [ ] Commit

## S4 — Storyboard and staging lock (cinematic-scene-designer + mythic-cinematographer-dp)

**Files:** Modify shots (beat_function + pressure_segment fields), storyboard panels under `storyboards/`, staged plates
- [ ] Per-panel generation with locked refs (2.39:1 master + 16:9 safe), slicing only if panel-per-shot fails QC
- [ ] Contact-physics grammar check: Wide→Medium→Close→Reaction coverage per action beat, one mechanical action per clip, real-time speed
- [ ] Animatic (panels + table-read audio) reviewed for retention beats at 0:00–0:30 and segment turns
- [ ] Commit

## S5 — Renders on existing lanes (freeze honored: no new lane code)

**Files:** Modify `video.ts` render path only to consume shipped compiler/reference-set (`compileRenderPrompt`, `buildReferenceSet`) behind existing lane contract; Vultr H3 primary, local previs first for every shot, import lane for any external takes
- [ ] Previs pass (local lane, $0) for all shots; human pick of composition
- [ ] Paid pass within reconciled budget (seed every shot, takes recorded with verdicts — no more draft-with-MP4-on-disk contradiction: `shot_show` takes must list every render)
- [ ] Content/QC on every take (probe + sampled-frame check via critic prompt until Task 10 lane exists)
- [ ] Commit + ledger reconciliation report

## S6 — Assemble, master, publish, measure (soundstage + packaging + critique)

**Files:** timelines/, `audio/score_master.wav`, thumbnail + 2 Shorts under film dir, `docs/verification/snow-wyrm-slice-report.md`
- [ ] Assemble with stems (J/L cuts 0.3s), loudness measured (target −14 LUFS streaming master, true-peak ≤ −1 dBTP; report both), grade (Kodak grain, 2.39:1)
- [ ] Export FCPXML+OTIO+EDL; verify timeline opens conceptually (XML schema + referenced files exist)
- [ ] Dedicated thumbnail shoot passes 150px test (downscale check + luminance delta measured); 2 feeder Shorts cut 9:16 with captions from aligned transcript
- [ ] Publish packet + metrics log template (CTR, retention curve, top comments) — measure at 48h/7d/28d, feed Check #3
- [ ] Run Critique Check #3 (fresh subagent, tier-2 provenance): does the artifact pass soul gates? Commit report

## After the slice (only on proof)

Resume prior plan Tasks 9–11 (Omni lane, vision critic, token ledger) and Lumina canvas — in that order — each TDD-gated, each justified by a named slice defect it fixes.

## Self-review

- Spec coverage: §18.1 niche ← S1; §17 packs/DNA ← S2; §6.6 voices ← S2/S3; §16.3 multishot ← S4; §15.1 pricing honesty ← S1/S5 budgets; §18.3 purge law ← S0 freeze + gates; Critique #2 fix ← S5/S6 proof-first sequencing.
- Placeholder scan: run before commit; model IDs/prices pinned from 2026-12-12 docs.
- Type consistency: `DialogueDNA`, `compileRenderPrompt`, `buildReferenceSet`, `assessImageContent` names match shipped code and prior plan.
