# Devil's Advocate Session Log

## Check #1 — Critique | 2026-12-13 00:15 | 29447dd
- **Result:** 15/22 PASS
- **Failing:** req-coverage, edge-cases, verification, no-secrets, no-overengineering, correct-order, deps-available, rollback-plan
- **Summary:** Plan is sound engineering but proves film late, lacks originality/packaging-test gates, and faces unverified live dependencies; product grades: niche demand B+, creativity C−, dialogue D+, workflow unproven end-to-end. Independent critic addendum pending.

## Check #2 — Critique | 2026-12-13 00:15 | 736b51a
- **Result:** 1/10 dimensions PASS (concept only)
- **Failing:** creativity, retention, dialogue, character consistency, visual quality, sound, packaging, deliverability, 10M probability
- **Summary:** Independent critic verdict FAIL: longest cut is 13.8s, cast sheets identical black files, all dialogue WAVs one identical silent placeholder, budgets 2–40× below spec's own math. Highest-leverage fix adopted: freeze tool work, promote vertical-slice proof (Task 12) to first priority.

## Check #3 - Critique | 2026-12-21 06:21 | 7b2da2d
- **Result:** 11/20 PASS
- **Failing:** logic-correct, edge-cases, input-validated, no-dead-code, no-code-smell, patterns-followed, tests-exist, boundaries-respected, no-hacky-shortcuts
- **Summary:** The honest-gate/structured-critic upgrade is real and the suite is green, but the Phase-3 seal is half-wired: film_assemble seals through the takes resolver while the cut still resolves clips from takes[] directly, so stale takes[] can pass the seal and cut a rejected take. Plus a non-proportional forced-alignment bug, unvalidated transcript JSON, two dead imports, duplicated Gemini transport, unledgered VLM spend in the runner, and no test for the Gemini ASR path.

## Check #4 - Critique | 2026-12-21 06:41 | 7b2da2d
- **Result:** 14/20 PASS
- **Failing:** logic-correct, edge-cases, input-validated, no-dead-code, no-code-smell, tests-exist
- **Summary:** Most Check #3 fixes are real and the suite is green (544 passed), but the runner's new verdict write-back only touches takes[] while the resolver makes jobs.json authoritative, so a re-audit can never reach the film_assemble seal. Inline words[] still produce Infinity/NaN captions, a persisted silent-stem transcript still scores WER 0 in captions_verify, one dead import remains, the runner duplicates the reference resolver with a divergent staged-plate lookup, and the staged/successor reference logic is untested.

## Check #5 - Critique | 2026-12-21 07:46 | 7b2da2d
- **Result:** 5/8 PASS
- **Failing:** edge-cases, no-dead-code, tests-exist
- **Summary:** The eight post-Check-#4 fixes are real and the suite is green, but the runner's jobs.json write-back cannot demote a kept roster-only take, the legacy fallback's verdict ordering and one calibration branch are dead, and there is still no test for the jobs.json write-back, the no-substitution rule, or newest-kept selection.

## Check #6 - Critique | 2026-12-21 11:31 | 9ad83d0
- **Result:** 13/20 PASS
- **Failing:** logic-correct, edge-cases, input-validated, no-dead-code, error-handling, naming-matches, patterns-followed
- **Summary:** The Voice Bible is real, tested and correctly wired into the shot lint (24kHz mono s16 normalization verified), but it is not hardened: a corrupt bible silently resets the version counter and overwrites an immutable reference, rejected enrollments leak temp WAVs, config identity is key-order sensitive, and reuse can return a lock whose file is gone. Plus two dead imports, an unvalidated character_id path, a reference_audio_uri that is really a path, and a duplicated assertAssetExists instead of store-level validation.

## Check #7 - Critique | 2026-12-21 12:12 | 64ce2ec
- **Result:** 12/20 PASS
- **Failing:** logic-correct, edge-cases, input-validated, no-placeholders, error-handling, no-code-smell, types-consistent, patterns-followed
- **Summary:** lockForSynthesis is small, pure and refuses the right locks, and the tool enforces the lock before any network call with spend/ledger/artifact metadata wired to it. But the default stem write can ENOENT on a fresh film (audio dir never created), a write failure after billed synthesis loses the spend and ledger record, character_id/line_id are unvalidated path segments (cross-film read), the provider string is cast instead of validated, seed/emotion_override are no-ops, the lane block is copy-pasted a third time, and the manifest still says voice_synthesis_lock: false.

## Check #8 - Critique | 2026-12-21 12:40 | 6e864b8
- **Result:** 10/20 PASS
- **Failing:** logic-correct, edge-cases, input-validated, no-dead-code, no-placeholders, error-handling, no-code-smell, patterns-followed, boundaries-respected, no-hacky-shortcuts
- **Summary:** The Lighting Contract is a real, tested store - canonical hash, append-only versions, genuine ffmpeg signalstats - but it silently lies for clips over ~1 minute (execFile's 1 MiB maxBuffer is hit, the partial stdout is accepted, and a 60s-black/30s-white clip measures yAvg 16 instead of ~89), scene_id is sanitized on write yet raw on read (lock 'seq 01' then check 'seq 01' finds nothing; '../../../outside' reads an arbitrary JSON and trusts its hash), concurrent locks crash with EPERM or lose versions, day_for_night is wrongly gated on exposure_lock, thresholds are compared after rounding, and the manifest still advertises lighting_contract: false.

## Check #9 - Critique | 2026-12-21 15:04 | Sprint 1 hardening slice
- **Result:** 8/20 PASS (round 1) → 12/20 PASS (round 2 closure verification); round-3 residual fixes verified by full suite 641 passed
- **Failing (round 2):** logic-correct, edge-cases, input-validated, auth-enforced, no-code-smell, types-consistent, no-regressions, boundaries-respected
- **Summary:** The fail-closed auth intent was real but the first draft shipped a YAML-broken compose file, a raw-patch shot-update injection (mintable kept status/forged takes), and a bridge that any browser tab could drive. All eleven findings were fixed structurally — quoted compose entry, whitelist patch with per-key audio merge, strict dotted-quad loopback, 16-char token floor, CORS default-off with a single decision point, store-level type guards, sanitized errors, bridge JSON/claim-header forgery guards on both mounts — and independently re-probed. Residuals accepted and documented in the check-9 log: no geo-lock HTTP test, no docker-compose execution on this host, unrevoked media object URLs.

## Check #10 - Critique | 2026-12-21 18:29 | Sprint 2 deps + streamable HTTP
- **Result:** 12/20 PASS (independent round); all findings then fixed by author and verified by full suite 646 passed
- **Failing (independent round):** logic-correct, edge-cases, auth-enforced, error-handling, no-code-smell, no-obvious-perf, boundaries-respected, no-hacky-shortcuts
- **Summary:** The dependency upgrade was honestly executed (audit independently reproduced at 0, zod-4 record() fixes complete, unknown-key behaviour probe-identical), but the streamable transport was operated on SDK defaults: unbounded sessions with no TTL, a full 71-tool server allocated before any validation, the operator's body-size knob wired to nothing on /mcp, DNS-rebinding protection off on tokenless loopback binds, and 500s leaking messages. Fixes wire the existing config into the new transport — read-first body routing under MCP_MAX_BODY_BYTES, session cap + idle sweep, pending-transport shutdown tracking, Host brake, sanitized errors, legacy-SSE deprecation with opt-out — and add raw protocol tests plus a discriminated-union client roundtrip.

## Check #11 - Critique | 2026-12-21 18:48 | Sprint 3 observability, readiness, CI, 1.0.0
- **Result:** 10/20 PASS (independent round); all findings F1-F10 then fixed by author and verified by full suite 659 passed
- **Failing (independent round):** logic-correct, edge-cases, input-validated, no-placeholders, error-handling, no-code-smell, no-obvious-perf, patterns-followed, boundaries-respected, no-hacky-shortcuts
- **Summary:** The logger spine was right (stderr-only, single-line JSON, never throws, stdio purity proven by zero console.* and green spawn tests) but its redaction missed spacing/case variants and caller fields could forge ts/level/event; the readiness probe could hang forever on a wedged ffmpeg and stampede spawns on an unauthenticated route; and the release docs described a CI workflow that had never run. Fixes: core-fields-win merge, expanded redaction + value scrubbing, per-key isolation, Error serialization, backpressure drop-until-drain, sampled rejection logs, probe timeouts + in-flight memoization, boolean-only /readyz with a disk floor, Node [20,22] CI matrix with trap-guarded smoke and honest pending-execution wording, 78 debris files deleted with gitignore guards. Residuals documented in the check-11 log.

## Check #12 - Critique | 2026-12-21 19:12 | Sprint 4 backup + skills evals
- **Result:** 11/20 PASS (independent round); all findings F1-F10 fixed by author and verified by full suite 678 passed
- **Failing (independent round):** logic-correct, edge-cases, input-validated, error-handling, no-code-smell, no-obvious-perf, patterns-followed, boundaries-respected, no-hacky-shortcuts
- **Summary:** Happy paths were real and the pending-live-runs honesty was intact, but a backup tool lives or died on its failure paths: restore overwrote targets and THEN reported failure, mid-backup crashes left husks that bricked the destination name, and junctioned studio trees crashed or silently vanished from the manifest. The grader's pass-rate denominator excluded missing outputs entirely, so generating almost nothing scored 1.0. Fixes: staged atomic backup with rename-on-success, symlink pre-scan refusal, streaming hashes, validated manifests, preflight restore where --force means make-identical, realpath containment, defined-checks denominator, and loosened eval regexes with failure-path tests for every probe.


## Check #13 - Critique | 2026-12-22 04:20 | Skill evals + delivery lane
- **Result:** 9/20 PASS
- **Failing:** process-discipline (check log filed after commit), no-placeholders, logic-correct, edge-cases, input-validated, no-dead-code, boundaries-respected, no-obvious-perf, no-code-smell, no-hacky-shortcuts
- **Summary:** The eval work is sound (34/34 with-skill vs 27/34 baseline) and the VPS is live on 1.1.0, but `film-pipeline.mjs` shipped with a missing `dirname` import, no `MCP_HTTP_TOKEN` headers, wrong `film_create`/`shot_create` contracts, and stage 5 calling a non-existent `film_deliver` tool; `link_lane.mjs` accepted raw channel ids in R2 keys and computed `film_id` from `now()` alone. All fixed before commit: `dirname` imported, bearer header added to every fetch, `film_deliver` replaced by a local `link_lane` call reusing the already-uploaded public URL, channel id validated against `^[A-Za-z0-9_-]+$`, `film_id` now carries a random suffix. Auto-delete and the native lane remain declared-but-unimplemented residuals.

## Check #14 - Critique | 2026-12-22 04:38 | Post-fix verification
- **Result:** 20/20 PASS
- **Failing:** none
- **Summary:** TypeScript compiles clean (`tsc --noEmit` exit 0); focused suites `skills-generate` 5/5 and `film-deliver` 3/3; full suite 659 passed / 2 skipped; VPS container `running healthy`, `/health` reports 1.1.0, `/readyz` reports ready with ffmpeg 8.0.1 inside the container.

## Check #13 - Critique | 2026-12-22 04:20 | Skill evals + delivery lane
- **Result:** 9/20 PASS
- **Failing:** process-discipline (log filed after commit), no-placeholders, logic-correct, edge-cases, input-validated, no-dead-code, boundaries-respected, no-obvious-perf, no-code-smell, error-handling, types-consistent, no-hacky-shortcuts
- **Summary:** The eval work is sound (34/34 with-skill vs 27/34 baseline, denominator = all defined checks) and the VPS is live on 1.1.0, but film-pipeline.mjs shipped with a missing dirname import, no MCP_HTTP_TOKEN headers, wrong film_create/shot_create contracts, and stage 5 calling a non-existent film_deliver tool; link_lane.mjs accepted raw channel ids in R2 keys and computed film_id from now() alone. All fixed before the follow-up commit: dirname imported, bearer header added to every fetch, film_deliver replaced by a local link_lane call reusing the already-uploaded public URL, channel id validated against ^[A-Za-z0-9_-]+$, film_id given a random suffix. Auto-delete and the native lane remain declared-but-unimplemented residuals.

## Check #14 - Critique | 2026-12-22 04:25 | Post-fix verification
- **Result:** 20/20 PASS
- **Failing:** none
- **Summary:** TypeScript compiles clean (TSC_EXIT=0); focused suites skills-generate 5/5 and film-deliver 3/3; full suite 659 passed / 2 skipped; VPS container running healthy, /health reports 1.1.0, /readyz reports ready with ffmpeg 8.0.1 inside the container. Check log indexed; fixes committed and pushed.


## Check #15 - Critique | 2026-12-22 13:03 | Video lane latency hardening
- **Result:** 13/20 PASS (independent review) -> all F1-F12 fixed before commit
- **Failing (independent round):** logic-correct, edge-cases, input-validated, error-handling, patterns-followed, docs-accurate, no-regressions
- **Summary:** Omni inline delivery returned a 5.25MB JSON per poll (4.2MB video + 1MB echoed input image), making one GET ~100s and polls 32-34s at local egress. Fixed with GCS URI delivery (OMNI_GCS_URI), first-frame compression (757KB -> ~125KB), structured fetch timeouts, shared gcs.ts URI normalization, duration-based cost truth, i2v-only-when-real-keyframe, and VLM network/timeout fallback. Live VPS 3s turbo render: submit 4.5s, polls 0.43-0.93s, completed 39.8s, job_download 10.6s -> qc=kept score 10, total 50.5s (was 3m7s + 60s timeout). Build exit 0, audit 0 (hono 4.13.28), full suite 702 passed / 2 skipped (2 load timeouts in video.test.ts re-run 43/43 in isolation), VPS running healthy 1.1.0, /readyz all true.

## Check #16 - Critique | 2026-12-23 06:40 | Batch render loop, VPS endpoint, GCS lifecycle
- **Result:** 15/20 PASS (independent review) -> F1-F5 addressed before commit
- **Failing (independent round):** docs-accurate, no-silent-omission (README row missing for render_batch; deploy doc version drift), boundaries-respected (plain-HTTP token path noted)
- **Summary:** render_batch is a genuine bounded-concurrency resumable loop (jobs.json truth, shared single lane instance, continuous-chain parent waits, QC retake lineage, submit_only, budget hard stop) with 9/9 tests; Streamable HTTP MCP client 6/6; film-batch CLI 5/5; gcs lifecycle 5/5 (25/25 focused). Store withKeyLock closes the concurrent append/update race. Build exit 0, audit 0, full suite 724 passed / 3 load-timeout flakes re-run 63/63 in isolation / 2 skipped. Verification: VPS healthy 1.1.0 pre-redeploy; redeploy to 1.2.0 follows this commit. Residuals accepted: plain-HTTP IP endpoint (move to CF HTTPS), GCS lifecycle applied on VPS ADC, Vultr 401 operator-blocked, long batch requests use submit_only + resume.


## Check #17 - Critique | 2026-12-23 12:30 | Production skill chain v3 (story -> prompts)
- **Result:** PASS on repo health stack; two docs-drift findings fixed before commit
- **Failing (initial):** docs-accuracy, no-silent-omission (stale installed plugin mirror; "57 tools" drift)
- **Summary:** Seven production skills (story -> creature -> screenplay -> DP/prompt compiler -> soundstage -> YouTube packaging -> MCP producer) each ship a deterministic zero-dependency Python gate (retention_scorer, continuity_ledger, bond_ledger, dialogue_scanner, prompt_compiler, audio_qc, title_generator), golden evals under skills/evals/, and a 20-prompt trigger matrix. Tool map verified against src/tools: exactly 72 registered tools, 0 missing either way. Installed plugin mirror synced byte-identical (SYNC_DIFF=0, 32 files), all 7 evals.json copied into the plugin, plugin README rewritten (7-gate table, 72 tools), plugin.json bumped to 3.1.0. Verification: tsc --noEmit exit 0, npm run build exit 0, npm audit 0 vulnerabilities, full suite 83 files / 735 passed / 2 skipped, focused skills tests 14/14. Residuals: live generation for the two new eval cases pending; trigger_evals.json is a static test-validated matrix.

## Check #19 - Critique | 2026-12-30 | Eterra bench archive + skill theory upgrade + dead film removal
- **Result:** PASS on repo health stack + 3-root sync
- **Failing (initial):** bench scripts hardcoded the deleted film001 path and a machine-local temp dir -> fixed to relative references + tempfile
- **Summary:** removed the_black_ford (VPS + local film001 -> temp trash); archived external theory + yt bench raw + 3 bench scripts in eterra-bench; upgraded 6 skills with retention/information-gap/memory/intent theory; build exit 0, skills tests 14/14, 8 skills byte-identical across 3 roots.

