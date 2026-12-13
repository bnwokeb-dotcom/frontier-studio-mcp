# Grand Dialogue & Rendering Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Level dialogue from quotable AI aphorisms to grand, meaningful, character-specific conversation, and upgrade the rendering path into a top-tier, QC-gated engine — delivered as an eval-tested skill workflow plus MCP tool upgrades, proven on a rebuilt Snow Wyrm sequence.

**Architecture:** Two tracks in one plan, executed in order. Track A builds the dialogue discipline as a tested skill (`subtext-screenplay-writer` upgrade) backed by mechanical validators and a TTS table-read gate in the existing MCP. Track B upgrades the prompt compiler, reference-set handling, content QC, multi-take/repair loop, and token-cost ledger so renders use Omni Flash/Veo/Nano Banana at full capability with no black-frame or fake-take acceptance. Track C (final) proves both tracks end-to-end on one rebuilt sequence with a blind comparison.

**Tech Stack:** TypeScript (ESM, Node ≥20), Vitest, FFmpeg/ffprobe, Python sidecars (WhisperX, speaker embedding), Vertex/Gemini APIs (Omni Flash 1.2, Veo 3.1, Nano Banana 3/Pro, Gemini 3.8 TTS replication), skill eval harness (`skill-creator` scripts).

**Spec:** `docs/superpowers/specs/2026-12-12-frontier-studio-v3-design.md` (§6.2, §6.4–6.9, §15, §16, §17, §18)

## Global Constraints

- No skill without a failing test first (writing-skills iron law): baseline scenarios run and recorded before any SKILL.md edit; no batching untested skills.
- Content QC hard gate (§18.2): every image/video artifact passes luminance histogram, non-black fraction, dimensions, and subject-presence checks; black frames refused at write time.
- Verbatim descriptor injection + per-sequence seed (§15.1, §16.3); image-to-video prompts describe motion only.
- Consent-gated voice cloning (§6.6); dialogue lines require locked `voiceRef`.
- Ledger money truth (§4.5): reserve → reconcile to actual → refund once; token-priced lanes record usage metadata.
- No placeholder tools presented as working (§18.3 purge law); every helper ships with a tool and a test.
- All existing tests stay green (383 passing at plan start); builds clean under strict TS.

## Baseline evidence (audit, 2026-12-12)

Dialogue corpus across staged films: Last Deal and Paper Boats lines are
sparse and mostly functional. The disease concentrates in Heart of the
Colossus: nearly every line is a symmetrical trailer aphorism —
"A god does not die when you break its bone. It dies when you make it
beg." / "Small men always bring iron to a conversation about blood." /
"Tell the Emperor his empire ends at this anvil." / "you still smell of
sulfur and treason." Markers: balanced antithesis, universal subject,
quotable motto per line, no tactic, no concrete circumstance, any
character could say any line. Paper Boats borderline case: "It floats,
Maya. Just like us." — greeting-card simile instead of a boy's actual
attention.

---

## Track A — Grand meaningful dialogue (skill workflow that works)

### Task 1: Baseline RED — dialogue failure corpus and eval set

**Files:**
- Create: `skills/grand-dialogue/evals/evals.json` (prompts only, per skill-creator schema)
- Create: `skills/grand-dialogue/evals/baseline-report.md`
- Test: n/a (eval harness run)

**Interfaces:**
- Consumes: staged dialogue lines quoted above; existing `subtext-screenplay-writer` skill (snapshot as baseline for improvement runs)
- Produces: frozen baseline outputs used by every later GREEN/REFACTOR comparison

- [ ] **Step 1: Write eval prompts (3 minimum, realistic)**

```json
{"skill_name":"grand-dialogue","evals":[
 {"id":1,"prompt":"Write the Malic vs Corvus negotiation at the anvil (8 lines). Malic must get Corvus to open the vent; Corvus must refuse without saying no.","expected_output":"Dialogue where every line pursues a tactic; no trailer aphorisms; blind-attributable speakers","files":[]},
 {"id":2,"prompt":"Maya tells her mother she met someone. 6 lines. The mother must learn it from what Maya fails to say.","expected_output":"Subtext carries the news; mother hears it before it is spoken","files":[]},
 {"id":3,"prompt":"Colossus speaks for the first time in 3,000 years, to the man trying to save it. 4 lines.","expected_output":"Nonhuman cadence, concrete memory, no motto lines","files":[]}]}
```

- [ ] **Step 2: Snapshot current skill, run baselines**

```bash
cp -r ~/.gemini/config/skills/subtext-screenplay-writer skills/grand-dialogue/old_skill_snapshot
# spawn with-skill (snapshot) AND without-skill runs in same turn, save under evals/iteration-0/{with_skill,without_skill}/outputs/
```

- [ ] **Step 3: Record baselinereport**: verbatim failure patterns per output scored against the marker list in Baseline evidence (antithesis count, motto count, tactic absence, speaker interchangeability).

- [ ] **Step 4: Commit** `feat(evals): grand-dialogue baseline corpus and eval prompts`

### Task 2: Dialogue DNA — structured voiceprint schema + backfill

**Files:**
- Create: `src/store/dialogue_dna.ts` (schema + parser + prompt-clause compiler)
- Modify: `src/store/asset.ts` (character register accepts optional `dialogue_dna`), `src/tools/registry.ts` (`asset_register` fields, `asset_list` has_dialogue_dna)
- Test: `test/store/dialogue-dna.test.ts`

**Interfaces:**
- Produces: `DialogueDNA { lexicon_include: string[]; lexicon_banish: string[]; syntax_habits: string; rhythm: string; signature_tactics: string[]; silence_profile: string; register_shifts: string }`, `formatDialogueDNAClause(dna): string` compiled verbatim into every dialogue prompt.

- [ ] **Step 1: Write failing tests**

```ts
test('register refuses hero character without dialogue_dna when present flag set', ...)
test('formatDialogueDNAClause injects lexicon_banish verbatim into prompt compile', ...)
test('backfill fixture: Elias dna bans "clean" abstractions, forces numbers/tools into lines', ...)
```

- [ ] **Step 2: Run, verify RED** (`npm test -- dialogue-dna`)
- [ ] **Step 3: Implement schema, store file `dialogue_dna.md` + `.json` beside `voice.md`; compiler joins clause after voice block.**
- [ ] **Step 4: Run tests GREEN; backfill DNA for the 8 staged characters (Elias, Daniel, Maya, Mother, Boy, Corvus, Malic, Colossus) + Snow Wyrm trio, each from their acting/voice files — banish lists seeded with their known AI-phrase tics.**
- [ ] **Step 5: Commit** `feat(store): DialogueDNA voiceprint schema and staged-cast backfill`

### Task 3: Skill authoring — tactic-first grand conversation workflow (GREEN)

**Files:**
- Modify: `~/.gemini/config/skills/subtext-screenplay-writer/SKILL.md` (copy to workspace first per skill-creator update rules; preserve name)
- Create: `references/dialogue-rewrites.md` (before/after worked examples), `references/ai-phrase-banlist.md`
- Test: eval harness iteration-1

**Interfaces:**
- Consumes: Task 1 baseline failures, Task 2 `formatDialogueDNAClause`
- Produces: skill whose recipe form (per writing-skills "match form to failure": shaping problem → positive recipe, not prohibition) is: every line = **tactic verb + objective + obstacle + one concrete circumstance** (tool, number, place, wound, price). Reference rewrites include:

Before (AI phrase): "A god does not die when you break its bone. It dies when you make it beg."
After (Corvus, tactic=warn-by-instruction under time pressure, vent steam rising): "Two steps left, General. That plate gives in about a minute — coat first, then you."

Before: "Small men always bring iron to a conversation about blood."
After (Colossus, tactic=confess fear sideways, counting its own fissures): "You brought nine irons. I counted while you were talking. Last time it was four."

- [ ] **Step 1: Write minimal skill addressing baseline failures only**: subtext stack per line (apparent/actual/hidden objective), tactic-verb requirement, specificity quota, idiolect injection from DialogueDNA, silence/interruption notation, motto ration (max 1 quotable line per scene, must be earned by 10+ plain lines), read-aloud rule (no line ships unheard — Task 4 gate).
- [ ] **Step 2: Run iteration-1 evals (with-skill vs snapshot baseline, same turn).**
- [ ] **Step 3: Grade with assertions**: `no_antithesis_motto`, `every_line_has_tactic`, `blind_speaker_attribution ≥3/4`, `concrete_detail_count ≥1 per 2 lines`, `read_aloud_fit` (words ÷ character pace ≤ shot duration).
- [ ] **Step 4: Commit** `feat(skill): grand-dialogue tactic-first workflow (eval iteration-1)`

### Task 4: Mechanical dialogue gates in MCP (validators + table read)

**Files:**
- Modify: `src/tools/continuity.ts` (`shot_table_validate` gains dialogue checks), `src/tools/audio.ts` (new `dialogue_table_read` tool)
- Create: `src/dialogue/scan.ts` (AI-phrase scanner: antithesis pattern, motto detection heuristic, exposition-to-intimate detector, banlist lexicon from DNA)
- Test: `test/dialogue/scan.test.ts`, `test/tools/dialogue-table-read.test.ts`

**Interfaces:**
- Produces: `scanDialogueLine(line, dna): { flags: string[]; motto: boolean }`; dialogue lines gain optional `tactic`, `subtext` fields in `audioBlock.dialogue[]`; `dialogue_table_read(film_id, sequence)` renders every line through locked voices + concat to `audio/table_read_<seq>.wav` with per-line durations vs shot durations report.

- [ ] **Step 1: Failing tests**: Colossus motto lines flag `motto+antithesis`; plain tactical lines pass; line without tactic on hero dialogue warns; table-read fake-lane fixture produces wav + duration report; duration overflow (line longer than shot) fails validation.
- [ ] **Step 2: Run RED.** **Step 3: Implement scanner + validator fields + table-read tool (reuse dialogue_render lane resolution).**
- [ ] **Step 4: Run GREEN; run scanner over all staged films, attach reports to baseline-report.md.**
- [ ] **Step 5: Commit** `feat(dialogue): AI-phrase scanner, tactic fields, TTS table-read gate`

### Task 5: REFACTOR — close loopholes, description optimization

- [ ] Run iteration-2 evals; read transcripts for new rationalizations ("aphorism is fine because character is poetic"); add counters as observable-predicate conditionals (e.g. motto allowed only if scene already has ≥10 plain lines — predicate, not nuance clause).
- [ ] Micro-test wording: 5 reps/variant vs no-guidance control on the tactic-recipe prompt; tighten until variance converges.
- [ ] Description optimization: 20 trigger evals (should/should-not), run loop, apply best description, show before/after.
- [ ] Commit skill + evals; install upgraded skill to runtime skills dir.

### Task 6: Rewrite pass — staged films' dialogue to grand standard

- [ ] Rewrite Snow Wyrm seq01 + Colossus seq01 dialogue under the skill (tactic-tagged), table-read both via locked/fake lanes, human listen, revise once.
- [ ] Commit rewritten shot JSONs + integration tests updated; old lines preserved in `dialogue/versions/` per §17 versioning law.

## Track B — Rendering engine upgrade (capable MCP tool)

### Task 7: Content QC hard gate (the black-sheet regression fix)

**Files:**
- Create: `src/media/content_qc.ts` (`assessImageContent(path): {meanLuma, brightFraction, subjectPresent}` via ffprobe + pixel stats; video variant via frame sampling)
- Modify: `src/tools/image.ts` (attach/generate paths), `src/bridge/web_bridge_server.ts` (capture acceptance), `src/store/asset.ts` attach
- Test: `test/media/content-qc.test.ts` with black-frame fixture cloned from the Colossus failure pattern

**Interfaces:** Consumes: existing `assertRealImage` magic-byte check. Produces: refusal `CONTENT_QC` with measured values; wired into every image write path.

- [ ] **Step 1: Failing test**: black 1920×1080 PNG with header text → refused; dim-but-real night plate (luma ~25 with subject) → passes with warning (predicate is bright-fraction + variance, not luma alone).
- [ ] **Step 2: RED.** **Step 3: Implement (ffmpeg signalstats/histogram + downscaled pixel sampling). Wire into attachImage, image_generate write-back, bridge completion.**
- [ ] **Step 4: GREEN + full suite.** **Step 5: Commit** `fix(qc): content gate refuses black-frame sheets at write time`

### Task 8: Prompt compiler v2 + reference-set builder

**Files:**
- Create: `src/prompt/render_compile.ts` (shot + dossier + style + geo + dialogue-DNA → lane anatomy; motion-only mode flag)
- Create: `src/lanes/reference_set.ts` (≤6 refs Omni rule: ≤3 per character ×2, first/last frame pair detection, ref video ≤3)
- Modify: `src/tools/video.ts` (`render_shot`, `shot_prompt_compile` consume compiler; `seed` per sequence persisted on film/sequence record)
- Test: `test/prompt/render-compile.test.ts`, `test/lanes/reference-set.test.ts`

**Interfaces:** Produces: `compileRenderPrompt(shot, ctx, {mode:'i2v'|'t2v'|'refs'}): {prompt, negativePrompt, refs, seed}`; negative prompt emitted as bare nouns; I2V mode emits motion-only text + general character terms.

- [ ] Steps 1–4 TDD as above: verbatim descriptor injection test, seed stability test, I2V motion-only test, ref-cap refusal test.
- [ ] **Step 5: Commit** `feat(render): prompt compiler v2 with reference sets and seeds`

### Task 9: Provider lanes to full capability (Omni 1.2 + Veo 3.1)

**Files:**
- Create: `src/lanes/video/omni.ts` (Interactions API: t2v/i2v/refs/first-last/extend/edit turns, GCS or inline delivery, async background mode)
- Modify: `src/lanes/video.ts`, `src/lanes/video/vultr.ts` (shared job contract), `src/tools/video.ts` (lane enum + quality mapping, `repair_shot` via Omni edit turn, `task` fallback param)
- Test: `test/lanes/omni.test.ts` (fixture HTTP: request shapes per mode, poll, usage parsing)

**Interfaces:** Lane contract unchanged (`verifyModel/estimatePrice/submit/status/result`); Omni estimate uses token math: 720p $0.07/s, 1080p $0.104/s, 4K $0.209/s (5,792 tok/s 720p @ $12/1M).

- [ ] Steps 1–4 TDD with fixtures (no network): each mode's request body asserted; extension ≤30s total enforced; edit-turn conversation state carried by interaction ID.
- [ ] **Step 5: Commit** `feat(lanes): Gemini Omni 1.2 lane with refs, interpolation, extend, conversational edit`

### Task 10: Multi-take + vision QC loop

**Files:**
- Create: `src/qc/take_critic.ts` (frame sampling → multimodal critic prompt vs sheet/plate refs + descriptor: identity drift, hands, text artifacts, black frames)
- Modify: `src/tools/video.ts` (`job_download` runs critic, records scores on take), `src/tools/editor.ts` (`qc_vision_audit` gains `--critic` mode), `src/store/shot.ts` take verdicts
- Test: `test/qc/take-critic.test.ts` (fixture critic responses → verdict mapping)

- [ ] TDD steps: drift score above threshold → verdict `rejected` with reasons; missing critic config → signal-only verdict honestly labelled.
- [ ] Commit `feat(qc): sampled-frame vision critic on every downloaded take`

### Task 11: Token-cost ledger + doctor model verification

**Files:**
- Modify: `src/budget.ts`, `src/lanes/video/omni.ts` (usage→USD), `src/tools/registry.ts` (`studio_doctor` per-model availability for global endpoints)
- Test: `test/budget-omni.test.ts`

- [ ] TDD: Omni usage tokens reconcile estimate→actual; doctor reports model presence without keys' values; preview/shutdown model IDs flagged from a pinned registry.
- [ ] Commit `feat(ledger): token-priced lane reconciliation and model doctor`

## Track C — Proof

### Task 12: End-to-end vertical slice, blind comparison, gauntlet

- [ ] Rebuild Snow Wyrm seq01 with: rewritten dialogue (Task 6) → table read → storyboard panels (locked refs) → Omni renders (refs + first/last) → critic QC → assembly with stems → export. All artifacts on disk, ledger reconciled.
- [ ] Blind A/B: old takes vs new takes, independent critic + operator review; publish results table in `docs/verification/2026-12-12-snow-wyrm-rebuild.md`.
- [ ] Full test suite + build green; adversarial critic pass on QC gate, ledger, prompt compiler.
- [ ] Commit `test(e2e): Snow Wyrm rebuild proof — grand dialogue, gated renders, reconciled ledger`

## Self-review checklist

- Spec coverage: §6.6 voice ← Tasks 2/4/6; §15.1 Omni/Veo ← Tasks 8/9/11; §15.2/§18.2 image QC ← Task 7/10; §16.3 verbatim/seed/motion-only ← Task 8; §17 versioning ← Task 6; §18.3 purge law ← Tasks 4/7; Lumina canvas OS deferred explicitly to follow-up plan (node graph UI after engine proof, per §15.5 honesty clause).
- Placeholder scan: no TBD/TODO; model IDs and prices pinned from docs fetched 2026-12-12.
- Type consistency: `compileRenderPrompt`, `scanDialogueLine`, `assessImageContent`, lane contract names used identically across tasks.

---

## Dominion Import (2026-12-12) — superseding inputs

Source system: `C:\Users\hp\Documents\PROJECTS\Dominion_Studio` (22 skills
in `.agents/skills/dominion-*`, doctrine in `04_Production_System/`,
validations in `Validators/`, canon in `02_Territories/`). Dominion is
the screenwriting brain; Frontier MCP is the execution engine. This
import supersedes the invented parts of Tasks 2–4 and 8–10 where they
conflict. No Dominion rule is copied forward silently — each import is
mapped below and eval-tested on arrival (Track A RED/GREEN unchanged).

| Dominion source | Frontier destination | Change to this plan |
|---|---|---|
| `DIALOGUE_VOICE_ENGINE_v1.md` §5 kill list (structural tells + banned lexicon), §5.3 blind separation, §3 earning test, §6 idiolect schema, §7 performance score, §8 subtext engineering | Task 4 `scanDialogueLine` pattern library; Task 2 DialogueDNA schema | DNA schema gains `UNSPEAKABLE`, `WORLD_ANCHOR`, `PRESSURE_SHIFT`, `ADDRESS_HABIT`, `PROFANITY` — superset of Task 2 draft. Scanner seeds §5.1/5.2 lists verbatim. Earning test (two-body pressure, asymmetric information, irreversibility, coverage viability) becomes a `shot_table_validate` scene gate |
| `dominion-dialogue-writer` skill (performance scores, one-knife law, silence-as-line) + `dominion-script-room` (draft/refine/adversarial/human roles, surgical patch contract with `REVISION_ID…VERDICT`, protected decisions, humor law) | Task 3 skill authoring | Skill recipe absorbs performance-score + knife structure; refinement passes become patch-only with protected-decisions list (territory, chooser, opponent strategy, runtime, irreversible act, blood price, ending residue) enforced in the tool layer |
| `dominion-character-designer` (Aura Engine: want→cost→restraint, 8 generators, 8 killers, aura test) + `CHARACTER_BIBLE_SPEC.md` | Spec §17 Character Bible v2 | Bible must carry WANT/cost or rebuild; ≥4 aura generators per Tier A principal, unique combinations; killers checked in sheet/pack QC. §17 item 2 gains aura fields |
| `VISUAL_PRODUCTION_OMNIFLASH_v1.md` (reference pack, 2×2 multishot contract, first/last chain classes A–D, motion map, extension 10→40s, resolution ladder, acceptance gates; written for Omni 1.1) | Tasks 8–10 | Reference-set builder adopts the Dominion reference pack (neutral plates front/¾/profile, 3s reference clip, hands+prop plate, performance grid, pair blocking plate) mapped to Omni 1.2's ≤6 images / ≤3 ref videos. Chain contract A–D adopted verbatim. Doc updated 1.1→1.2 at import |
| `GOLDEN_EXEMPLARS_v1.md` (3 complete annotated dialogue scenes) | Task 1 eval set | Exemplars become the gold-standard shape references for GREEN grading (shape transfers, lines never copied) |
| Gauntlet (`GAUNTLET_LOOP_QUALITY_STRATEGY`, `Gauntlet_Loop_Specification_v5`) + review tiers 0–3 (`CLAUDE.md`) | Track C verification | Proof pass runs fan-out → cold attack → blind comparison → refinement with tier-labelled provenance; repair same defect ≤2× then change strategy or kill; `REBUILD_DELTA` records mandatory |
| Origination (`CLAUDE.md`, `CINEMA_DOCTRINE_v1`, hunt doctrine: territory→question→discovery→package pairs tested pre-draft→15-play field→Guillotine/Mute Cut/Blind Duel→3 survivors) | Spec §16.4 | Packaging moves earlier: title/thumbnail pairs are tested at origination, before full cards — supersedes "package the finished film" sequencing |

Unchanged: honesty clause — Dominion itself forbids promising views/CTR;
the portfolio logic (field of 15, eliminate to 3, series compounding)
is how hit probability is manufactured, never guaranteed per film.

### Dominion triage (2026-12-12, operator correction)

Dominion_Studio is documentary-shaped and bloated; it is a quarry of
ideas, not an adopted system. The import table above is a source pool
only. Explicit triage:

**Pick (each must pass Track A evals or be dropped):**
- No-model-prose kill list (§5.1 structural tells, §5.2 lexical bans) → scanner patterns, distilled to machine-checkable forms only
- Blind separation test → Track A assertion (≤1 attribution error)
- Idiolect lock *fields* (lexicon set/banish, sentence length, grammar habit, evasion, pressure shift, unspeakable, world anchor) → DialogueDNA, trimmed to fields that change generated lines
- Performance score fields (want / cannot-say / tactic switch / tell / reaction delay / exit state) → dialogue line schema
- Earning test (pressure, asymmetry, irreversibility, coverage) → one validator gate, four booleans
- Aura core only: want→cost→restraint + hands-that-know/refusal generators → character bible fields; the 8×8 machinery is not imported
- Reference pack + first/last chain classes A–D (Omni doc) → Tasks 8–9, simplified to our shot fields
- Gauntlet principle (fresh-context blind attack, tier-labelled provenance) → Track C proof method

**Reject:**
- Documentary narration architecture (Modes A/W/C shares, narrator contracts, voiceover-first outputs) — our films are acted fiction, dialogue/silence/picture led
- Canon-lock bureaucracy, territory/hunt tournament (15-play field, Guillotine/Mute Cut), stage gates and receipt validators, discovery-evidence hashing — process theatre that produces paperwork, not films
- Model-routing org charts and roleplay reviewer tiers as compliance claims
- Any Dominion prose rule that cannot be expressed as a checkable pattern or eval assertion

**Level-up sequence (lean, fiction-first):**
1. DialogueDNA + scanner + table-read (Tasks 2, 4) seeded with distilled kill list — measured by blind attribution on existing cast scenes, baseline vs new
2. Skill recipe (Task 3) only after scanner/DNA exist — skill teaches judgment the machines can't, eval-gated
3. Rendering gates (Tasks 7–10): content QC, reference packs, chain contract, vision critic
4. One vertical slice (Task 12) judged blind against old takes — ship only what wins; everything else stays in the quarry
