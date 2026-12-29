// src/tools/batch.ts — render_batch: bounded-concurrency, resumable batch render.
//
// Production loop for multi-shot films (a 30-min film is ~450 × 4s shots):
//   - resume: jobs.json is the durable truth. Shots with a completed take whose
//     artifact still exists are skipped; in-flight jobs are adopted (polled to
//     completion) instead of resubmitted; failed jobs are retried only when
//     retry_failed is set.
//   - dependency order: a shot with chain_from_shot_id or continuity:'continuous'
//     waits until its parent's job is downloaded (tail_frame.png exists) before
//     submitting. Cycles are dropped gracefully (parent treated as none).
//   - bounded concurrency: at most `concurrency` jobs in flight at once.
//   - money law: every submit rides submitShotRender (estimate → ensureBudget →
//     submit → reserve → ledger → jobs.json); dead jobs refund via
//     pollJobWithLane; completed jobs reconcile via finalizeJobDownload.
//   - one shared lane instance per batch: one ADC token refresh instead of one
//     per poll/download (the single-call tools build a fresh lane each time).
//   - retakes: a QC-rejected take is re-submitted as repair_shot (restyle) up to
//     max_retakes times, lineage recorded on the child job.
//   - submit_only: submit every pending shot and return handles immediately.
import { z } from 'zod';
import { readdir, stat } from 'node:fs/promises';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { studioPaths } from '../store/paths.js';
import { initStudio, getActiveFilm } from '../store/studio.js';
import { filmMetaOrThrow } from '../store/film.js';
import { shotShow } from '../store/shot.js';
import type { ShotRecord } from '../store/shot.js';
import { readJobs } from '../store/jobs.js';
import type { VideoJobEntry } from '../store/jobs.js';
import { assertKeyframeAnchor } from '../store/keyframes.js';
import { StudioError, errValidation } from '../errors.js';
import { guard, out } from './registry.js';
import {
  submitShotRender,
  resolveVideoLane,
  pollJobWithLane,
  finalizeJobDownload,
  jobEntryOrThrow,
  loadReferenceImages,
} from './video.js';
import { MAX_CHARACTERS, MAX_REFERENCE_IMAGES } from '../lanes/reference_set.js';
import type { VideoLane, VideoQuality } from '../lanes/video.js';

export type BatchLane = 'vultr' | 'vertex' | 'omni';

export interface RenderBatchOptions {
  studioRoot: string;
  filmId: string;
  shotIds?: string[];
  lane?: BatchLane;
  quality?: VideoQuality;
  aspectRatio?: string;
  concurrency?: number;
  pollIntervalMs?: number;
  timeoutS?: number;
  maxRetakes?: number;
  resume?: boolean;
  retryFailed?: boolean;
  submitOnly?: boolean;
  strictStaging?: boolean;
  allowUnanchored?: boolean;
  useIdentityRefs?: boolean;
  onProgress?: (p: { done: number; total: number; shotId: string; status: string; jobId?: string }) => void;
}

export interface BatchShotResult {
  shot_id: string;
  status: 'completed' | 'rejected' | 'failed' | 'skipped' | 'pending';
  job_id?: string;
  artifact_path?: string;
  qc_verdict?: string;
  qc_score?: number | null;
  cost_usd?: number;
  reason?: string;
  error?: string;
}

export interface RenderBatchSummary {
  film_id: string;
  lane: BatchLane;
  quality: VideoQuality;
  total: number;
  submitted: number;
  resumed: number;
  retakes: number;
  completed: number;
  rejected: number;
  failed: number;
  skipped: number;
  pending: number;
  total_cost_usd: number;
  budget_exceeded: boolean;
  elapsed_s: number;
  results: BatchShotResult[];
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, Math.max(0, ms)));

async function fileExists(p: string | undefined): Promise<boolean> {
  if (!p) return false;
  try {
    const st = await stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

/** Mirrors submitShotRender's chain resolution exactly: explicit
 *  chain_from_shot_id wins; continuity:'continuous' auto-chains from the
 *  previous shot in sorted shot-file order. */
function resolveParentId(shot: ShotRecord, allSortedIds: string[]): string | undefined {
  if (shot.chainFromShotId) return shot.chainFromShotId;
  if (shot.continuity === 'continuous') {
    const idx = allSortedIds.indexOf(shot.id);
    if (idx > 0) return allSortedIds[idx - 1];
  }
  return undefined;
}

function inCycle(shotId: string, parentOf: Map<string, string | undefined>): boolean {
  const seen = new Set<string>([shotId]);
  let cur = parentOf.get(shotId);
  while (cur) {
    if (seen.has(cur)) return true;
    seen.add(cur);
    cur = parentOf.get(cur);
  }
  return false;
}

export async function runRenderBatch(opts: RenderBatchOptions): Promise<RenderBatchSummary> {
  const start = Date.now();
  const studioRoot = opts.studioRoot;
  const paths = studioPaths(studioRoot);
  const laneName: BatchLane = opts.lane ?? 'omni';
  const quality: VideoQuality = opts.quality ?? 'standard';
  const concurrency = Math.min(12, Math.max(1, Math.floor(opts.concurrency ?? 4)));
  const pollIntervalMs = Math.min(60_000, Math.max(50, Math.floor(opts.pollIntervalMs ?? 2000)));
  const timeoutS = Math.max(5, Math.floor(opts.timeoutS ?? 600));
  const maxRetakes = Math.min(3, Math.max(0, Math.floor(opts.maxRetakes ?? 0)));
  const resume = opts.resume !== false;
  const retryFailed = opts.retryFailed === true;
  const submitOnly = opts.submitOnly === true;

  await initStudio(paths);
  const filmId = opts.filmId.trim();
  if (!filmId) throw errValidation('film_id is required', 'pass film_id (or create one with film_create)');
  await filmMetaOrThrow(paths, filmId);

  // Full sorted shot roster — continuity parents resolve against it even when
  // shot_ids selects a subset.
  let allSortedIds: string[] = [];
  try {
    allSortedIds = (await readdir(paths.shotsDir(filmId)))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (allSortedIds.length === 0) {
    throw errValidation(`film "${filmId}" has no shots`, 'declare shots with shot_create before render_batch');
  }

  let selectedIds: string[];
  if (opts.shotIds && opts.shotIds.length > 0) {
    selectedIds = [...new Set(opts.shotIds.map((s) => s.trim()).filter(Boolean))];
    if (selectedIds.length === 0) {
      throw errValidation('shot_ids must contain at least one non-empty shot id', 'omit shot_ids to render every shot');
    }
  } else {
    selectedIds = allSortedIds;
  }

  const shots: ShotRecord[] = [];
  for (const id of selectedIds) shots.push(await shotShow(paths, filmId, id)); // NOT_FOUND before spend

  // Parent dependencies among selected shots (cycles dropped gracefully).
  const selectedSet = new Set(selectedIds);
  const parentOf = new Map<string, string | undefined>();
  for (const shot of shots) {
    const p = resolveParentId(shot, allSortedIds);
    parentOf.set(shot.id, p && p !== shot.id && selectedSet.has(p) ? p : undefined);
  }
  for (const shot of shots) {
    if (parentOf.get(shot.id) && inCycle(shot.id, parentOf)) parentOf.set(shot.id, undefined);
  }

  // Resume scan: jobs.json is the durable truth.
  const jobs = await readJobs(paths, filmId);
  const jobsByShot = new Map<string, VideoJobEntry[]>();
  for (const j of jobs) {
    const list = jobsByShot.get(j.shot_id) ?? [];
    list.push(j);
    jobsByShot.set(j.shot_id, list);
  }

  type UnitState = 'pending' | 'waiting' | 'inflight' | 'done';
  interface Unit {
    shot: ShotRecord;
    parentId?: string;
    state: UnitState;
    jobId?: string;
    parentJobId?: string;
    resumed: boolean;
    retakes: number;
    result?: BatchShotResult;
  }

  let submittedCount = 0;
  let resumedCount = 0;
  let retakesCount = 0;
  let budgetExceeded = false;
  let doneCount = 0;
  const units: Unit[] = [];

  for (const shot of shots) {
    const unit: Unit = {
      shot,
      ...(parentOf.get(shot.id) ? { parentId: parentOf.get(shot.id) } : {}),
      state: 'pending',
      resumed: false,
      retakes: 0,
    };
    const shotJobs = jobsByShot.get(shot.id) ?? [];
    if (resume && shotJobs.length > 0) {
      let completedValid: VideoJobEntry | undefined;
      for (let i = shotJobs.length - 1; i >= 0; i -= 1) {
        const j = shotJobs[i];
        if (j.status === 'completed' && j.artifact_path && (await fileExists(j.artifact_path))) {
          completedValid = j;
          break;
        }
      }
      if (completedValid) {
        if (completedValid.qc_verdict === 'rejected' && maxRetakes > 0) {
          // Existing rejected take: retake it via repair lineage (counts as
          // the first retake of the budget).
          unit.parentJobId = completedValid.job_id;
          unit.retakes = 1;
        } else {
          unit.state = 'done';
          unit.jobId = completedValid.job_id;
          unit.result = {
            shot_id: shot.id,
            status: completedValid.qc_verdict === 'rejected' ? 'rejected' : 'skipped',
            job_id: completedValid.job_id,
            artifact_path: completedValid.artifact_path,
            ...(completedValid.qc_verdict !== undefined ? { qc_verdict: completedValid.qc_verdict } : {}),
            ...(completedValid.qc_score !== undefined ? { qc_score: completedValid.qc_score } : {}),
            ...(completedValid.actual_cost_usd !== undefined ? { cost_usd: completedValid.actual_cost_usd } : {}),
            reason: completedValid.qc_verdict === 'rejected' ? 'existing_take_rejected' : 'already_completed',
          };
        }
      } else {
        const inflight = [...shotJobs].reverse().find((j) => j.status === 'pending' || j.status === 'in_progress');
        if (inflight) {
          unit.jobId = inflight.job_id;
          unit.resumed = true;
          resumedCount += 1;
        } else {
          const last = shotJobs[shotJobs.length - 1];
          if (last && (last.status === 'failed' || last.status === 'cancelled' || last.status === 'expired') && !retryFailed) {
            unit.state = 'done';
            unit.jobId = last.job_id;
            unit.result = {
              shot_id: shot.id,
              status: 'failed',
              job_id: last.job_id,
              error: last.error_verbatim ?? `job ${last.status}`,
              reason: 'previous_job_failed',
            };
          }
          // else: no job, or a completed job whose artifact vanished → resubmit
        }
      }
    }
    units.push(unit);
  }

  let lane: VideoLane | undefined;
  const getLane = async (): Promise<VideoLane> => {
    if (!lane) lane = await resolveVideoLane(studioRoot, laneName);
    return lane;
  };

  const selectIdentityRefs = (refs: ShotRecord['refs']): ShotRecord['refs'] => {
    const outRefs: ShotRecord['refs'] = [];
    const seenChars = new Set<string>();
    for (const r of refs) {
      if (outRefs.length >= MAX_REFERENCE_IMAGES) break;
      if (r.role === 'character') {
        if (seenChars.has(r.assetId) || seenChars.size < MAX_CHARACTERS) {
          seenChars.add(r.assetId);
          outRefs.push(r);
        }
      }
    }
    for (const r of refs) {
      if (outRefs.length >= MAX_REFERENCE_IMAGES) break;
      if (r.role !== 'character') outRefs.push(r);
    }
    return outRefs;
  };

  const submitUnit = async (unit: Unit): Promise<void> => {
    const isRetake = unit.parentJobId !== undefined;
    const isChained = Boolean(unit.parentId || unit.shot.chainFromShotId || unit.shot.continuity === 'continuous');
    const hasCharacterRef = (unit.shot.refs ?? []).some((r) => r.role === 'character');
    let referenceImages: Array<{ data: Buffer; mimeType: string }> | undefined;
    if (opts.useIdentityRefs && laneName === 'omni' && !isRetake && !isChained && hasCharacterRef) {
      referenceImages = await loadReferenceImages(paths, filmId, selectIdentityRefs(unit.shot.refs));
    }
    if (!isRetake && !referenceImages) {
      await assertKeyframeAnchor(paths, filmId, { id: unit.shot.id, sequence: unit.shot.sequence }, opts.allowUnanchored === true);
    }
    const sub = await submitShotRender({
      studioRoot,
      paths,
      filmId,
      shot: unit.shot,
      quality,
      tool: isRetake ? 'repair_shot' : 'render_shot',
      laneName,
      lane: await getLane(),
      ...(opts.strictStaging ? { strictStaging: true } : {}),
      ...(opts.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}),
      ...(referenceImages ? { referenceImages } : {}),
      ...(isRetake && unit.parentJobId ? { parentJobId: unit.parentJobId } : {}),
    });
    unit.jobId = sub.jobId;
    submittedCount += 1;
    if (isRetake) retakesCount += 1;
  };

  if (submitOnly) {
    // Pre-mark already-inflight units so workers only touch unsubmitted shots.
    const toSubmit: Unit[] = [];
    for (const unit of units) {
      if (unit.state === 'done') continue;
      if (unit.jobId) {
        unit.state = 'done';
        unit.result = { shot_id: unit.shot.id, status: 'pending', job_id: unit.jobId, reason: 'adopted_inflight' };
        continue;
      }
      toSubmit.push(unit);
    }
    let idx = 0;
    const workerCount = Math.min(concurrency, toSubmit.length);
    const submitWorker = async (): Promise<void> => {
      while (!budgetExceeded) {
        const i = idx;
        idx += 1;
        if (i >= toSubmit.length) break;
        const unit = toSubmit[i];
        try {
          await submitUnit(unit);
          unit.state = 'done';
          unit.result = { shot_id: unit.shot.id, status: 'pending', job_id: unit.jobId };
        } catch (e) {
          unit.state = 'done';
          const msg = e instanceof Error ? e.message : String(e);
          if (e instanceof StudioError && e.code === 'BUDGET') budgetExceeded = true;
          unit.result = { shot_id: unit.shot.id, status: 'failed', ...(unit.jobId ? { job_id: unit.jobId } : {}), error: msg };
        }
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => submitWorker()));
    // Mark any unstarted units after budget exhaustion as skipped.
    for (const unit of toSubmit) {
      if (unit.state === 'done') continue;
      unit.state = 'done';
      unit.result = { shot_id: unit.shot.id, status: 'skipped', reason: 'budget_exceeded', error: 'budget exceeded before submit' };
    }
  } else {
    const runUnit = async (unit: Unit): Promise<void> => {
      const shot = unit.shot;
      let accumulatedCost = 0;
      try {
        let final: BatchShotResult | undefined;
        // Outer loop: initial attempt + retakes on QC rejection.
        for (;;) {
          const attemptStart = Date.now();
          if (!unit.jobId) {
            try {
              await submitUnit(unit);
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (e instanceof StudioError && e.code === 'BUDGET') budgetExceeded = true;
              final = { shot_id: shot.id, status: 'failed', ...(unit.jobId ? { job_id: unit.jobId } : {}), error: msg };
              break;
            }
          }
          const deadline = attemptStart + timeoutS * 1000;
          let status: 'completed' | 'failed' | 'cancelled' | 'expired' | 'pending' | 'in_progress' = 'pending';
          let lastError: string | undefined;
          for (;;) {
            const entry = await jobEntryOrThrow(paths, filmId, unit.jobId!);
            const { wire } = await pollJobWithLane({
              paths,
              filmId,
              entry,
              lane: await getLane(),
              toolName: 'render_batch',
            });
            status = wire.status;
            if (status === 'completed') break;
            if (status === 'failed' || status === 'cancelled' || status === 'expired') {
              lastError = wire.error_verbatim ?? `job ${status}`;
              break;
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              lastError = `timed out after ${timeoutS}s (job still ${status})`;
              break;
            }
            await sleep(Math.min(pollIntervalMs, remaining));
          }
          if (status !== 'completed') {
            final = {
              shot_id: shot.id,
              status: 'failed',
              job_id: unit.jobId,
              error: lastError ?? `job ${status}`,
              ...(accumulatedCost > 0 ? { cost_usd: Math.round(accumulatedCost * 10000) / 10000 } : {}),
            };
            break;
          }

          // Download + QC + reconcile through the shared lane (the lane's
          // status() cached the interaction body, so result() reuses it).
          const entry = await jobEntryOrThrow(paths, filmId, unit.jobId!);
          const jobRef = {
            jobId: entry.job_id,
            ...(entry.requested_duration_s !== undefined ? { durationS: entry.requested_duration_s } : {}),
            ...(entry.quality !== undefined ? { quality: entry.quality } : {}),
          };
          const sharedLane = await getLane();
          const art = await sharedLane.result(jobRef);
          const dl = await finalizeJobDownload({
            studioRoot,
            paths,
            filmId,
            entry,
            st: { status: 'completed', progress: 100 },
            art,
            toolName: 'render_batch',
          });
          accumulatedCost += dl.actual_cost_usd ?? 0;
          if (dl.qc_verdict === 'rejected' && unit.retakes < maxRetakes) {
            unit.retakes += 1;
            unit.parentJobId = unit.jobId;
            unit.jobId = undefined;
            continue;
          }
          final = {
            shot_id: shot.id,
            status: dl.qc_verdict === 'rejected' ? 'rejected' : 'completed',
            job_id: dl.job_id,
            artifact_path: dl.artifact_path,
            qc_verdict: dl.qc_verdict,
            qc_score: dl.qc_score,
            ...(accumulatedCost > 0 ? { cost_usd: Math.round(accumulatedCost * 10000) / 10000 } : {}),
          };
          break;
        }
        unit.result = final;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (e instanceof StudioError && e.code === 'BUDGET') budgetExceeded = true;
        unit.result = {
          shot_id: shot.id,
          status: 'failed',
          ...(unit.jobId ? { job_id: unit.jobId } : {}),
          ...(accumulatedCost > 0 ? { cost_usd: Math.round(accumulatedCost * 10000) / 10000 } : {}),
          error: msg,
        };
      } finally {
        unit.state = 'done';
      }
    };

    const running = new Set<Promise<void>>();
    const schedule = (): void => {
      // Promote waiting units whose parent reached a terminal state.
      for (const u of units) {
        if (u.state !== 'waiting') continue;
        const p = u.parentId ? units.find((x) => x.shot.id === u.parentId) : undefined;
        if (!p || p.state === 'done') u.state = 'pending';
      }
      while (!budgetExceeded && running.size < concurrency) {
        const next = units.find((u) => u.state === 'pending');
        if (!next) break;
        next.state = 'inflight';
        let task!: Promise<void>;
        task = (async () => {
          try {
            await runUnit(next);
          } finally {
            running.delete(task);
            doneCount += 1;
            if (opts.onProgress) {
              try {
                opts.onProgress({
                  done: doneCount,
                  total: units.length,
                  shotId: next.shot.id,
                  status: next.result?.status ?? 'done',
                  ...(next.result?.job_id ? { jobId: next.result.job_id } : {}),
                });
              } catch {
                // progress callbacks are best-effort
              }
            }
            schedule();
          }
        })();
        running.add(task);
      }
    };

    // Initial: a pending unit with an unfinished parent waits for it.
    for (const u of units) {
      if (u.state !== 'pending' || !u.parentId) continue;
      const p = units.find((x) => x.shot.id === u.parentId);
      if (p && p.state !== 'done') u.state = 'waiting';
    }
    schedule();
    while (running.size > 0) {
      await Promise.race(running).catch(() => {});
    }
  }

  for (const u of units) {
    if (!u.result) {
      u.result = {
        shot_id: u.shot.id,
        status: 'skipped',
        ...(u.jobId ? { job_id: u.jobId } : {}),
        reason: budgetExceeded ? 'budget_exceeded' : 'not_started',
        ...(budgetExceeded ? { error: 'budget exceeded before submit' } : {}),
      };
    }
  }

  const results = units.map((u) => u.result!);
  const count = (s: BatchShotResult['status']): number => results.filter((r) => r.status === s).length;
  const totalCost = results.reduce((sum, r) => {
    // Skipped/already-done takes are prior spend, not this batch's cost.
    if (r.status === 'skipped' || r.reason === 'existing_take_rejected' || r.reason === 'previous_job_failed') return sum;
    return sum + (r.cost_usd ?? 0);
  }, 0);

  return {
    film_id: filmId,
    lane: laneName,
    quality,
    total: units.length,
    submitted: submittedCount,
    resumed: resumedCount,
    retakes: retakesCount,
    completed: count('completed'),
    rejected: count('rejected'),
    failed: count('failed'),
    skipped: count('skipped'),
    pending: count('pending'),
    total_cost_usd: Math.round(totalCost * 10000) / 10000,
    budget_exceeded: budgetExceeded,
    elapsed_s: Math.round((Date.now() - start) / 100) / 10,
    results,
  };
}

export function registerBatchTools(server: McpServer, studioRoot: string): void {
  const paths = studioPaths(studioRoot);

  server.tool(
    'render_batch',
    'Bounded-concurrency, resumable batch render for a film (default lane omni): submits missing shots, adopts in-flight jobs, skips completed takes, waits for continuous-chain parents, polls + downloads + QC + reconciles each job, and optionally retakes QC-rejected takes. Returns a per-shot summary with costs and artifact paths. submit_only submits pending handles concurrently (bounded by concurrency) and skips polling/dependency waiting. use_identity_refs attaches approved character sheets + location plates directly in Omni reference_to_video mode on unchained shots while chained shots stay on parent tail_frame.png.',
    {
      film_id: z.string().optional(),
      shot_ids: z.array(z.string()).optional(),
      lane: z.enum(['vultr', 'vertex', 'omni']).optional(),
      quality: z.enum(['turbo', 'standard', 'max', 'ultra', '2K', '4K']).optional(),
      aspect_ratio: z.enum(['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']).optional(),
      concurrency: z.number().int().min(1).max(12).optional(),
      poll_interval_ms: z.number().int().min(50).max(60000).optional(),
      timeout_s: z.number().int().min(5).max(7200).optional(),
      max_retakes: z.number().int().min(0).max(3).optional(),
      resume: z.boolean().optional(),
      retry_failed: z.boolean().optional(),
      submit_only: z.boolean().optional(),
      strict_staging: z.boolean().optional(),
      allow_unanchored: z.boolean().optional(),
      use_identity_refs: z.boolean().optional(),
    },
    async (a, extra) => guard(async () => {
      await initStudio(paths);
      const filmId = a.film_id ?? (await getActiveFilm(paths));
      const ex = extra as
        | {
            _meta?: { progressToken?: string | number };
            sendNotification?: (n: unknown) => Promise<void>;
          }
        | undefined;
      const progressToken = ex?._meta?.progressToken;
      const onProgress =
        progressToken !== undefined && typeof ex?.sendNotification === 'function'
          ? (p: { done: number; total: number; shotId: string; status: string }) => {
              void ex
                .sendNotification!({
                  method: 'notifications/progress',
                  params: {
                    progressToken,
                    progress: p.done,
                    total: p.total,
                    message: `${p.shotId}: ${p.status}`,
                  },
                })
                .catch(() => {});
            }
          : undefined;
      const summary = await runRenderBatch({
        studioRoot,
        filmId,
        ...(a.shot_ids ? { shotIds: a.shot_ids } : {}),
        ...(a.lane ? { lane: a.lane } : {}),
        ...(a.quality ? { quality: a.quality } : {}),
        ...(a.aspect_ratio ? { aspectRatio: a.aspect_ratio } : {}),
        ...(a.concurrency !== undefined ? { concurrency: a.concurrency } : {}),
        ...(a.poll_interval_ms !== undefined ? { pollIntervalMs: a.poll_interval_ms } : {}),
        ...(a.timeout_s !== undefined ? { timeoutS: a.timeout_s } : {}),
        ...(a.max_retakes !== undefined ? { maxRetakes: a.max_retakes } : {}),
        ...(a.resume !== undefined ? { resume: a.resume } : {}),
        ...(a.retry_failed !== undefined ? { retryFailed: a.retry_failed } : {}),
        ...(a.submit_only !== undefined ? { submitOnly: a.submit_only } : {}),
        ...(a.strict_staging !== undefined ? { strictStaging: a.strict_staging } : {}),
        ...(a.allow_unanchored !== undefined ? { allowUnanchored: a.allow_unanchored } : {}),
        ...(a.use_identity_refs !== undefined ? { useIdentityRefs: a.use_identity_refs } : {}),
        ...(onProgress ? { onProgress } : {}),
      });
      return out(summary);
    }),
  );
}
