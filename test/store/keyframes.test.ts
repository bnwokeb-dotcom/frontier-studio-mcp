// test/store/keyframes.test.ts — anchor-first: a contracted shot renders only
// on an approved keyframe of the active lighting contract.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import {
  approveKeyframe,
  assertKeyframeAnchor,
  readApprovedKeyframe,
} from '../../src/store/keyframes.js';
import { writeLightingBible } from '../../src/store/lighting_bible.js';
import { studioPaths } from '../../src/store/paths.js';

const execFile = promisify(execFileCb);

const contract = {
  key_direction: 'camera_left',
  color_temp_k: 5600,
  shadow_hardness: 'soft',
  exposure_lock: true,
  forbidden_shifts: ['day_for_night'],
};

describe('keyframe anchor gate', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'fsm-keyframes-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function makeStill(dest: string, color = '#808080'): Promise<void> {
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', `color=c=${color}:size=160x90:duration=0.1`,
      '-frames:v', '1', dest,
    ]);
  }

  it('is not required when the scene has no lighting contract', async () => {
    const paths = studioPaths(root);
    const status = await assertKeyframeAnchor(paths, 'film_k', { id: 'seq01-shot01', sequence: 'seq01' });
    expect(status.required).toBe(false);
  });

  it('refuses a contracted shot without an approved keyframe, and passes after approval', async () => {
    const paths = studioPaths(root);
    await writeLightingBible(paths, 'film_k', { sceneId: 'seq01', contract });
    const shot = { id: 'seq01-shot01', sequence: 'seq01' };

    await expect(assertKeyframeAnchor(paths, 'film_k', shot)).rejects.toThrow(/no approved keyframe/);

    const still = join(root, 'still.png');
    await makeStill(still);
    const approved = await approveKeyframe(paths, 'film_k', shot, still);
    expect(approved.lighting_hash).toMatch(/^lh_/);
    expect(approved.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(approved.stats.yAvg).toBeGreaterThan(0);

    const status = await assertKeyframeAnchor(paths, 'film_k', shot);
    expect(status.required).toBe(true);
    expect(status.keyframe?.sha256).toBe(approved.sha256);
  });

  it('refuses a keyframe that predates the active contract', async () => {
    const paths = studioPaths(root);
    await writeLightingBible(paths, 'film_k', { sceneId: 'seq01', contract });
    const shot = { id: 'seq01-shot01', sequence: 'seq01' };
    const still = join(root, 'still.png');
    await makeStill(still);
    await approveKeyframe(paths, 'film_k', shot, still);

    await writeLightingBible(paths, 'film_k', { sceneId: 'seq01', contract: { ...contract, color_temp_k: 3200 } });
    await expect(assertKeyframeAnchor(paths, 'film_k', shot)).rejects.toThrow(/predates the active lighting contract/);
  });

  it('records the override instead of refusing when allow_unanchored is set', async () => {
    const paths = studioPaths(root);
    await writeLightingBible(paths, 'film_k', { sceneId: 'seq01', contract });
    const status = await assertKeyframeAnchor(paths, 'film_k', { id: 'seq01-shot01', sequence: 'seq01' }, true);
    expect(status.required).toBe(true);
    expect(status.keyframe).toBeNull();
    expect(await readApprovedKeyframe(paths, 'film_k', 'nope')).toBeNull();
  });

  it('refuses to approve a keyframe without a contract', async () => {
    const paths = studioPaths(root);
    const still = join(root, 'still.png');
    await makeStill(still);
    await expect(
      approveKeyframe(paths, 'film_k', { id: 'seq01-shot01', sequence: 'seq01' }, still),
    ).rejects.toThrow(/no lighting contract/);
  });
});
