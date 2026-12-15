import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { shotCreate, shotShow } from '../../src/store/shot.js';
import { upsertTake } from '../../src/store/takes.js';
import { studioPaths } from '../../src/store/paths.js';
import { assetRegister } from '../../src/store/asset.js';

async function freshShot() {
  const root = mkdtempSync(join(tmpdir(), 'takes-'));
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
