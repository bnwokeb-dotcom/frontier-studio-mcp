// test/store/lighting_bible.test.ts — the Lighting Contract: stable hash,
// immutable versions, and a measured drift check that names only declared shifts.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import {
  activeLightingContract,
  checkLightingDrift,
  lightingHash,
  measureFrameStats,
  readLightingBible,
  validateLightingContract,
  writeLightingBible,
  type LightingContract,
} from '../../src/store/lighting_bible.js';
import { studioPaths } from '../../src/store/paths.js';

const execFile = promisify(execFileCb);

const contract: LightingContract = {
  key_direction: 'camera_left',
  color_temp_k: 3200,
  shadow_hardness: 'hard',
  exposure_lock: true,
  forbidden_shifts: ['day_for_night', 'mixed_color_temp'],
};

describe('lighting contract store', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'fsm-lighting-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('hashes a contract stably, ignoring key order', () => {
    const reordered = { forbidden_shifts: contract.forbidden_shifts, exposure_lock: true, shadow_hardness: 'hard', color_temp_k: 3200, key_direction: 'camera_left' } as LightingContract;
    expect(lightingHash(contract)).toBe(lightingHash(reordered));
    expect(lightingHash(contract)).toMatch(/^lh_[0-9a-f]{16}$/);
  });

  it('validates the required fields', () => {
    expect(validateLightingContract(contract)).toEqual([]);
    const bad = validateLightingContract({ ...contract, color_temp_k: 99999, key_direction: '' });
    expect(bad.join('\n')).toMatch(/key_direction/);
    expect(bad.join('\n')).toMatch(/color_temp_k/);
  });

  it('keeps immutable versions and reuses an identical re-declaration', async () => {
    const paths = studioPaths(root);
    const first = await writeLightingBible(paths, 'film_l', { sceneId: 'seq01', contract });
    expect(first.reused).toBe(false);
    expect(first.lighting_hash).toBe(lightingHash(contract));

    const again = await writeLightingBible(paths, 'film_l', { sceneId: 'seq01', contract });
    expect(again.reused).toBe(true);
    expect(again.bible.versions).toHaveLength(1);

    const changed = await writeLightingBible(paths, 'film_l', {
      sceneId: 'seq01',
      contract: { ...contract, color_temp_k: 5600 },
    });
    expect(changed.bible.versions).toHaveLength(2);
    const active = await activeLightingContract(paths, 'film_l', 'seq01');
    expect(active?.contract.color_temp_k).toBe(5600);
    expect(active?.lighting_hash).toBe(changed.lighting_hash);
    expect((await readLightingBible(paths, 'film_l', 'seq01'))?.versions).toHaveLength(2);
  });

  it('measures real frame statistics from a rendered clip', async () => {
    const mp4 = join(root, 'dim.mp4');
    await execFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=#202030:size=320x180:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4]);
    const stats = await measureFrameStats(mp4);
    expect(stats.yAvg).toBeGreaterThan(0);
    expect(stats.yAvg).toBeLessThan(90);
    expect(stats.uAvg).toBeGreaterThan(90); // blue-ish cast
  });

  it('names only the shifts the contract forbids', () => {
    const base = { yAvg: 100, uAvg: 128, vAvg: 128, yRange: 80 };
    const same = checkLightingDrift(contract, base, { ...base, yAvg: 104 });
    expect(same.passed).toBe(true);

    const dark = checkLightingDrift(contract, base, { ...base, yAvg: 40 });
    expect(dark.passed).toBe(false);
    expect(dark.shifts).toEqual(['day_for_night']); // exposure_shift is not forbidden by this contract
    expect(dark.deltas.luma).toBe(-60);

    const tinted = checkLightingDrift(contract, base, { ...base, uAvg: 145 });
    expect(tinted.shifts).toContain('mixed_color_temp');

    // A shift the contract does NOT forbid is measured but not named.
    const permissive = checkLightingDrift({ ...contract, forbidden_shifts: [] }, base, { ...base, yAvg: 20 });
    expect(permissive.passed).toBe(true);
    expect(permissive.deltas.luma).toBe(-80);
  });

  it('names day_for_night regardless of exposure lock, but exposure_shift only when locked', () => {
    const base = { yAvg: 100, uAvg: 128, vAvg: 128, yRange: 80 };
    const dark = { yAvg: 20, uAvg: 128, vAvg: 128, yRange: 80 };
    const unlocked = checkLightingDrift(
      { ...contract, exposure_lock: false, forbidden_shifts: ['day_for_night', 'exposure_shift'] },
      base,
      dark,
    );
    expect(unlocked.shifts).toEqual(['day_for_night']);

    const locked = checkLightingDrift(
      { ...contract, exposure_lock: true, forbidden_shifts: ['exposure_shift'] },
      base,
      dark,
    );
    expect(locked.shifts).toEqual(['exposure_shift']);
  });

  it('serializes concurrent declarations: no version is lost', async () => {
    const paths = studioPaths(root);
    const contracts = [3200, 4000, 4800, 5600, 6400].map((k) => ({ ...contract, color_temp_k: k }));
    await Promise.all(
      contracts.map((c) => writeLightingBible(paths, 'film_l', { sceneId: 'seq02', contract: c })),
    );
    const bible = await readLightingBible(paths, 'film_l', 'seq02');
    expect(bible?.versions).toHaveLength(contracts.length);
    expect(bible?.versions.map((v) => v.contract.color_temp_k).sort((a, b) => a - b)).toEqual([3200, 4000, 4800, 5600, 6400]);
  });

  it('refuses an unsafe scene id and a tampered bible', async () => {
    const paths = studioPaths(root);
    await expect(
      writeLightingBible(paths, 'film_l', { sceneId: '../outside', contract }),
    ).rejects.toThrow();

    const path = join(paths.filmDir('film_l'), 'lighting', 'seq09.json');
    await mkdir(join(paths.filmDir('film_l'), 'lighting'), { recursive: true });
    await writeFile(
      path,
      JSON.stringify({ film_id: 'film_l', scene_id: 'seq09', active_hash: 'lh_forged', versions: [], updated_at: 'x' }),
      'utf8',
    );
    await expect(activeLightingContract(paths, 'film_l', 'seq09')).rejects.toThrow(/corruption/);
  });
});
