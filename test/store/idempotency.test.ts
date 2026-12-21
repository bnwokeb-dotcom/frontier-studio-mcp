// test/store/idempotency.test.ts — one key, one effect.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withIdempotency, idempotencyRecordPath } from '../../src/store/idempotency.js';

describe('withIdempotency', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'fsm-idem-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('runs once per key and replays the recorded result', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; return { job_id: `job_${runs}`, cost: 0.45 }; };

    const first = await withIdempotency(root, 'render_shot', 'take-1', fn);
    const second = await withIdempotency(root, 'render_shot', 'take-1', fn);

    expect(runs).toBe(1);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual(first.result);
  });

  it('does not share records across tools or keys', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; return runs; };
    await withIdempotency(root, 'render_shot', 'k', fn);
    await withIdempotency(root, 'repair_shot', 'k', fn);
    await withIdempotency(root, 'render_shot', 'k2', fn);
    expect(runs).toBe(3);
  });

  it('always runs without a key', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; return runs; };
    expect((await withIdempotency(root, 'render_shot', undefined, fn)).replayed).toBe(false);
    expect((await withIdempotency(root, 'render_shot', '  ', fn)).replayed).toBe(false);
    expect(runs).toBe(2);
  });

  it('does not record a failed run: an error leaves the key free for a retry', async () => {
    let runs = 0;
    const fail = async () => { runs += 1; throw new Error('lane down'); };
    await expect(withIdempotency(root, 'render_shot', 'k', fail)).rejects.toThrow('lane down');
    const retry = await withIdempotency(root, 'render_shot', 'k', async () => { runs += 1; return 'ok'; });
    expect(retry.replayed).toBe(false);
    expect(runs).toBe(2);
  });

  it('is stable and filesystem-safe on disk', () => {
    const p1 = idempotencyRecordPath(root, 'render_shot', 'a/b:c d');
    const p2 = idempotencyRecordPath(root, 'render_shot', 'a/b:c d');
    expect(p1).toBe(p2);
    expect(p1).toMatch(/[\\/]\.idempotency[\\/][0-9a-f]{32}\.json$/);
  });
});
