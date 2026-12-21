// test/store/takes.test.ts — One resolver for shot takes: shots/*.json takes[]
// merged with jobs.json so the roster can never drift from the job verdicts.
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveShotTakes,
  selectedTake,
  keptTake,
  latestTake,
  upsertTake,
} from '../../src/store/takes.js';
import type { ShotRecord } from '../../src/store/shot.js';
import type { VideoJobEntry } from '../../src/store/jobs.js';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { shotCreate } from '../../src/store/shot.js';
import { studioPaths } from '../../src/store/paths.js';
import { assetRegister } from '../../src/store/asset.js';

function shot(id: string, takes: ShotRecord['takes'] = []): Pick<ShotRecord, 'id' | 'takes'> {
  return { id, takes };
}

function job(over: Partial<VideoJobEntry> & Pick<VideoJobEntry, 'job_id'>): VideoJobEntry {
  return {
    shot_id: 's1',
    lane: 'vultr',
    status: 'completed',
    submitted_ts: '2026-12-21T00:00:00.000Z',
    prompt_version: '1',
    ...over,
  };
}

describe('resolveShotTakes — single truth for shot takes', () => {
  it('heals a stale pending take with the settled verdict from jobs.json', () => {
    const takes = resolveShotTakes(
      shot('s1', [{ jobId: 'j1', verdict: 'pending', costUsd: 0.27 }]),
      [job({ job_id: 'j1', shot_id: 's1', qc_verdict: 'kept', qc_score: 9.8, qc_method: 'signal+vlm' })],
    );

    expect(takes).toHaveLength(1);
    expect(takes[0]).toMatchObject({
      jobId: 'j1',
      verdict: 'kept',
      costUsd: 0.27,
      qcScore: 9.8,
      qcMethod: 'signal+vlm',
      source: 'job',
    });
  });

  it('turns a completed job with a rejected qc verdict into a take even when takes[] is empty', () => {
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'j1', shot_id: 's1', qc_verdict: 'rejected', qc_issues: ['flicker_spike_detected'] }),
    ]);

    expect(takes).toHaveLength(1);
    expect(takes[0].verdict).toBe('rejected');
    expect(takes[0].qcIssues).toEqual(['flicker_spike_detected']);
  });

  it('keeps an orphan take that has no job row (imported / legacy)', () => {
    const takes = resolveShotTakes(shot('s1', [{ jobId: 'imp_1', verdict: 'kept' }]), []);

    expect(takes).toHaveLength(1);
    expect(takes[0]).toMatchObject({ jobId: 'imp_1', verdict: 'kept', source: 'take' });
  });

  it('keeps needs_review as its own verdict (never promoted to kept)', () => {
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'j1', shot_id: 's1', qc_verdict: 'needs_review', qc_method: 'signal' }),
    ]);

    expect(takes[0].verdict).toBe('needs_review');
    expect(keptTake(takes)).toBeUndefined();
    expect(selectedTake(takes)?.jobId).toBe('j1');
  });

  it('ignores jobs for other shots and jobs that are not completed or carry no take evidence', () => {
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'other', shot_id: 's2', qc_verdict: 'kept' }),
      job({ job_id: 'no_qc_no_art', shot_id: 's1' }),
      job({ job_id: 'failed', shot_id: 's1', status: 'failed' }),
      job({ job_id: 'ok', shot_id: 's1', qc_verdict: 'kept' }),
    ]);

    expect(takes.map((t) => t.jobId)).toEqual(['ok']);
  });

  it('prefers an older kept take over a newer rejected retake and reports the latest take', () => {
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'j_kept', shot_id: 's1', qc_verdict: 'kept', qc_method: 'signal+vlm' }),
      job({ job_id: 'j_rej', shot_id: 's1', qc_verdict: 'rejected' }),
    ]);

    expect(keptTake(takes)?.jobId).toBe('j_kept');
    expect(selectedTake(takes)?.jobId).toBe('j_kept');
    expect(latestTake(takes)?.jobId).toBe('j_rej');
  });

  it('never trusts a legacy kept verdict written without qc_method', () => {
    // Pre-v2 job_download wrote `kept` from a constant pseudo-score. That is
    // not evidence: it resolves as needs_review until re-audited.
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'legacy', shot_id: 's1', qc_verdict: 'kept', qc_score: 9.3 }),
    ]);
    expect(takes[0].verdict).toBe('needs_review');
    expect(takes[0].notes).toContain('re-audit');

    // A kept verdict from the structured critic carries qc_method and stands.
    const v2 = resolveShotTakes(shot('s1'), [
      job({ job_id: 'v2', shot_id: 's1', qc_verdict: 'kept', qc_score: 10, qc_method: 'signal+vlm' }),
    ]);
    expect(v2[0].verdict).toBe('kept');
  });

  it('prefers the latest kept take when more than one take is kept', () => {
    const takes = resolveShotTakes(shot('s1'), [
      job({ job_id: 'k1', shot_id: 's1', qc_verdict: 'kept', qc_method: 'signal+vlm' }),
      job({ job_id: 'k2', shot_id: 's1', qc_verdict: 'kept', qc_method: 'signal+vlm' }),
    ]);
    expect(keptTake(takes)?.jobId).toBe('k2');
  });

  it('is a pure function of the two stores (jobs.json verdict wins over a conflicting settled take)', () => {
    const takes = resolveShotTakes(
      shot('s1', [{ jobId: 'j1', verdict: 'kept' }]),
      [job({ job_id: 'j1', shot_id: 's1', qc_verdict: 'rejected' })],
    );

    expect(takes).toHaveLength(1);
    expect(takes[0].verdict).toBe('rejected');
  });
});

// ---------------------------------------------------------------------------
// upsertTake merge semantics (the runner and the download path both rely on it)
// ---------------------------------------------------------------------------

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

async function freshShot() {
  const root = mkdtempSync(join(tmpdir(), 'takes-'));
  roots.push(root);
  const paths = studioPaths(root);
  await initStudio(paths);
  await filmCreate(paths, 'film-test', { title: 'T', logline: 'one honest sentence' });
  await assetRegister(paths, 'film-test', {
    kind: 'location',
    assetId: 'loc_room',
    descriptor: 'a bare stone room with one small window, cold grey light',
  });
  const shot = await shotCreate(paths, 'film-test', {
    id: 'shot01',
    sequence: 'seq01',
    action: 'a coin turns',
    geoBlock: 'a room',
    refs: [{ assetId: 'loc_room', role: 'location' }],
    camera: { lens: '50mm', move: 'static', framing: 'medium_ots', rig: 'tripod', reason: 'hold the beat still so the action reads' },
    audioBlock: {},
    durationS: 5,
  });
  return { paths, filmId: 'film-test', shotId: shot.id };
}

describe('upsertTake', () => {
  it('adds a take once', async () => {
    const { paths, filmId, shotId } = await freshShot();
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending', costUsd: 0.1 });
    expect(shot.takes).toEqual([{ jobId: 'j1', verdict: 'pending', costUsd: 0.1 }]);
  });

  it('is idempotent by jobId (no duplicates)', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    expect(shot.takes.filter((t) => t.jobId === 'j1')).toHaveLength(1);
  });

  it('advances a verdict in place', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'kept', costUsd: 0.102 });
    expect(shot.takes[0]).toEqual({ jobId: 'j1', verdict: 'kept', costUsd: 0.102 });
  });

  it('never regresses a settled verdict back to pending', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'rejected' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    expect(shot.takes[0].verdict).toBe('rejected');
  });

  it('keeps multiple distinct jobs', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'rejected' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j2', verdict: 'kept' });
    expect(shot.takes.map((t) => t.jobId)).toEqual(['j1', 'j2']);
    expect(shot.takes.map((t) => t.verdict)).toEqual(['rejected', 'kept']);
  });
});
