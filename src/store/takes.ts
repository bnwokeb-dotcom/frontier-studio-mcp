import type { StudioPaths } from './paths.js';
import { shotShow, shotUpdate, type ShotRecord, type TakeEntry } from './shot.js';

const VERDICT_RANK: Record<TakeEntry['verdict'], number> = { pending: 0, rejected: 1, kept: 2 };

/**
 * Merge one take into a shot's takes[] by jobId.
 * - One entry per job: a re-download or a poll never duplicates a take.
 * - Verdicts advance (pending → rejected/kept) but never regress to pending,
 *   so a settled judgement cannot be silently reopened.
 */
export async function upsertTake(
  paths: StudioPaths,
  filmId: string,
  shotId: string,
  take: TakeEntry,
): Promise<ShotRecord> {
  const shot = await shotShow(paths, filmId, shotId);
  const idx = shot.takes.findIndex((t) => t.jobId === take.jobId);

  let takes: TakeEntry[];
  if (idx === -1) {
    takes = [...shot.takes, take];
  } else {
    const existing = shot.takes[idx];
    const verdict =
      VERDICT_RANK[take.verdict] < VERDICT_RANK[existing.verdict] ? existing.verdict : take.verdict;
    takes = shot.takes.map((t, i) => (i === idx ? { ...existing, ...take, verdict } : t));
  }

  return shotUpdate(paths, filmId, shotId, { takes });
}
