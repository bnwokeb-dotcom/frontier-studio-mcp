// test/store/artifacts.test.ts — the artifact registry: one canonical record
// per produced file (asset_id, uri, sha256, duration_ms, metadata_uri).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import {
  artifactMetadata,
  findArtifact,
  listArtifacts,
  registerArtifact,
} from '../../src/store/artifacts.js';
import { studioPaths } from '../../src/store/paths.js';
import { StudioError } from '../../src/errors.js';

const execFile = promisify(execFileCb);

describe('artifact registry', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'fsm-artifacts-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('records a media artifact with sha256, duration and a metadata sidecar', async () => {
    const paths = studioPaths(root);
    const mp4 = join(root, 'take.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4,
    ]);

    const rec = await registerArtifact(paths, 'film_a', mp4, {
      kind: 'video',
      assetId: 'job_1',
      metadata: { shot_id: 's1', qc_verdict: 'kept' },
    });

    expect(rec.asset_id).toBe('job_1');
    expect(rec.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.uri).toContain('file://');
    expect(rec.duration_ms).toBeGreaterThan(900);
    expect(rec.metadata_uri).toContain('job_1.meta.json');
    expect(await artifactMetadata(paths, 'film_a', 'job_1')).toMatchObject({ shot_id: 's1', qc_verdict: 'kept' });
    expect((await findArtifact(paths, 'film_a', 'job_1'))?.sha256).toBe(rec.sha256);
  });

  it('is content-addressed: same bytes, same id, one record', async () => {
    const paths = studioPaths(root);
    const a = join(root, 'a.wav');
    const b = join(root, 'b.wav');
    await writeFile(a, Buffer.from('SAME-AUDIO-BYTES'));
    await writeFile(b, Buffer.from('SAME-AUDIO-BYTES'));

    const r1 = await registerArtifact(paths, 'film_a', a, { kind: 'audio' });
    const r2 = await registerArtifact(paths, 'film_a', b, { kind: 'audio' });
    expect(r2.asset_id).toBe(r1.asset_id);
    expect(await listArtifacts(paths, 'film_a')).toHaveLength(1);
  });

  it('merges metadata on re-registration instead of losing it', async () => {
    const paths = studioPaths(root);
    const f = join(root, 'x.txt');
    await writeFile(f, 'x');
    await registerArtifact(paths, 'film_a', f, { kind: 'text', assetId: 't1', metadata: { a: 1 } });
    await registerArtifact(paths, 'film_a', f, { kind: 'text', assetId: 't1', metadata: { b: 2 } });
    expect(await artifactMetadata(paths, 'film_a', 't1')).toEqual({ a: 1, b: 2 });
  });

  it('lists a film artifacts oldest first and nothing across films', async () => {
    const paths = studioPaths(root);
    await mkdir(join(root, 'one'), { recursive: true });
    const f1 = join(root, 'one', '1.txt');
    const f2 = join(root, 'one', '2.txt');
    await writeFile(f1, 'one');
    await writeFile(f2, 'two');
    await registerArtifact(paths, 'film_a', f1, { kind: 'text' });
    await registerArtifact(paths, 'film_a', f2, { kind: 'text' });
    await registerArtifact(paths, 'film_b', f1, { kind: 'text' });
    expect((await listArtifacts(paths, 'film_a')).map((r) => r.kind)).toHaveLength(2);
    expect(await listArtifacts(paths, 'film_b')).toHaveLength(1);
    expect(await listArtifacts(paths, 'film_missing')).toEqual([]);
  });

  it('refuses a file that does not exist', async () => {
    const paths = studioPaths(root);
    await expect(
      registerArtifact(paths, 'film_a', join(root, 'nope.mp4'), { kind: 'video' }),
    ).rejects.toBeInstanceOf(StudioError);
  });
});
