import type { StudioPaths } from './paths.js';
import { shotShow, shotUpdate, type ShotRecord, type TakeEntry } from './shot.js';
import type { VideoJobEntry } from './jobs.js';

const VERDICT_RANK: Record<TakeEntry['verdict'], number> = { pending: 0, rejected: 1, kept: 2 };

/**
 * Merge one take into a shot's takes[] by jobId.
 * - One entry per job: a re-download or a poll never duplicates a take.
 * - Verdicts advance (pending → rejected/kept) but never regress to pending,
 *   so a settled judgement cannot be silently reopened.
 */
/**
 * Merge one take into a shot's takes[] by jobId.
 * - One entry per job: a re-download or a poll never duplicates a take.
 * - Verdicts advance (pending → rejected/kept) but never regress to pending,
 *   so a settled judgement cannot be silently reopened.
 * - `force` is for a fresh audit: the new verdict replaces the old one even
 *   when it is lower (a re-audit may demote a stale kept take). Only the
 *   harness passes it, right after judging the take.
 */
export async function upsertTake(
  paths: StudioPaths,
  filmId: string,
  shotId: string,
  take: TakeEntry,
  opts: { force?: boolean } = {},
): Promise<ShotRecord> {
  const shot = await shotShow(paths, filmId, shotId);
  const idx = shot.takes.findIndex((t) => t.jobId === take.jobId);

  let takes: TakeEntry[];
  if (idx === -1) {
    takes = [...shot.takes, take];
  } else {
    const existing = shot.takes[idx];
    const verdict =
      !opts.force && VERDICT_RANK[take.verdict] < VERDICT_RANK[existing.verdict]
        ? existing.verdict
        : take.verdict;
    takes = shot.takes.map((t, i) => (i === idx ? { ...existing, ...take, verdict } : t));
  }

  return shotUpdate(paths, filmId, shotId, { takes });
}

// ---------------------------------------------------------------------------
// One resolver, one truth (Phase 3 seal loop).
//
// takes[] and jobs.json can drift (historical takes[] rows carry `pending`
// while jobs.json holds the settled qc_verdict). Every reader goes through
// resolveShotTakes(): the union of both stores, with jobs.json's settled
// qc_verdict authoritative for a job that exists, takes[] supplying cost/notes
// and covering takes with no job row.
// ---------------------------------------------------------------------------

export type ResolvedTakeVerdict = 'pending' | 'kept' | 'rejected' | 'needs_review';

/** One mapping from a critic verdict to a take row verdict. */
export function takeVerdictFor(qcVerdict: 'kept' | 'rejected' | 'needs_review'): TakeEntry['verdict'] {
  return qcVerdict === 'kept' ? 'kept' : qcVerdict === 'rejected' ? 'rejected' : 'pending';
}

export interface ResolvedTake {
  jobId: string;
  verdict: ResolvedTakeVerdict;
  costUsd?: number;
  notes?: string;
  qcScore?: number | null;
  qcMethod?: 'signal' | 'signal+vlm';
  qcIssues?: string[];
  source: 'take' | 'job';
}

export function resolveShotTakes(
  shot: Pick<ShotRecord, 'id' | 'takes'>,
  jobs: VideoJobEntry[],
): ResolvedTake[] {
  const jobTakes = new Map<string, VideoJobEntry>();
  for (const j of jobs) {
    if (j.shot_id !== shot.id) continue;
    if (j.status !== 'completed') continue;
    // A completed job without a verdict or an artifact never produced a take.
    if (!j.qc_verdict && !j.artifact_path) continue;
    jobTakes.set(j.job_id, j);
  }

  const takeById = new Map<string, TakeEntry>();
  for (const t of shot.takes ?? []) takeById.set(t.jobId, t);

  const out: ResolvedTake[] = [];
  const seen = new Set<string>();

  // jobs.json order = submission order (chronological ledger).
  for (const j of jobs) {
    if (!jobTakes.has(j.job_id) || seen.has(j.job_id)) continue;
    seen.add(j.job_id);
    const t = takeById.get(j.job_id);
    const costUsd = t?.costUsd ?? j.actual_cost_usd;
    // A kept verdict written before the structured critic existed (no
    // qc_method) came from the constant pseudo-score. It is not evidence:
    // treat it as needs_review until the take is re-audited.
    const legacyKeep = j.qc_verdict === 'kept' && !j.qc_method;
    const verdict: ResolvedTakeVerdict = legacyKeep ? 'needs_review' : j.qc_verdict ?? t?.verdict ?? 'pending';
    out.push({
      jobId: j.job_id,
      verdict,
      ...(costUsd !== undefined ? { costUsd } : {}),
      ...(legacyKeep ? { notes: 'legacy kept verdict without qc_method — re-audit required' } : t?.notes !== undefined ? { notes: t.notes } : {}),
      ...(j.qc_score !== undefined ? { qcScore: j.qc_score } : {}),
      ...(j.qc_method !== undefined ? { qcMethod: j.qc_method } : {}),
      ...(j.qc_issues !== undefined ? { qcIssues: j.qc_issues } : {}),
      source: 'job',
    });
  }

  // Orphan takes: no job row (imports, legacy) — the roster is all we have.
  for (const t of shot.takes ?? []) {
    if (seen.has(t.jobId)) continue;
    seen.add(t.jobId);
    out.push({
      jobId: t.jobId,
      verdict: t.verdict,
      ...(t.costUsd !== undefined ? { costUsd: t.costUsd } : {}),
      ...(t.notes !== undefined ? { notes: t.notes } : {}),
      source: 'take',
    });
  }

  return out;
}

/** The newest take a cut should use: an existing kept take wins over a newer rejected retake.
 *  "Newest" is resolved order: jobs by submission, then orphan takes (which
 *  carry no timestamp and are treated as the newest roster entries). */
export function keptTake(takes: ResolvedTake[]): ResolvedTake | undefined {
  for (let i = takes.length - 1; i >= 0; i -= 1) {
    if (takes[i].verdict === 'kept') return takes[i];
  }
  return undefined;
}

/** The last take in resolved order. */
export function latestTake(takes: ResolvedTake[]): ResolvedTake | undefined {
  return takes.length > 0 ? takes[takes.length - 1] : undefined;
}

/** Selection order for the cut: kept → latest non-rejected → latest. */
export function selectedTake(takes: ResolvedTake[]): ResolvedTake | undefined {
  const kept = keptTake(takes);
  if (kept) return kept;
  for (let i = takes.length - 1; i >= 0; i -= 1) {
    if (takes[i].verdict !== 'rejected') return takes[i];
  }
  return latestTake(takes);
}
