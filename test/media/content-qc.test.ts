// test/media/content-qc.test.ts — Task 7: content QC hard gate.
// Regression source: film_heart_of_colossus sheets were black frames
// (mean luma 9.4, 0% pixels > 40) saved as canonical identity.
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assessImageContent } from '../../src/media/content_qc.js';
import { studioPaths } from '../../src/store/paths.js';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { assetRegister, attachImage } from '../../src/store/asset.js';

const exec = promisify(execFile);
let root: string;
let paths: ReturnType<typeof studioPaths>;
let blackPng: string; let nightPng: string; let normalPng: string;

async function ffmpeg(args: string[]): Promise<void> {
  await exec('ffmpeg', ['-y', '-v', 'error', ...args]);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fsm-qc-'));
  blackPng = join(root, 'black.png');
  nightPng = join(root, 'night.png');
  normalPng = join(root, 'normal.png');
  // Near-black frame with only a small header-like bright box (Colossus pattern)
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=1', '-vf', 'drawbox=x=10:y=10:w=120:h=14:c=white:t=fill', '-frames:v', '1', blackPng]);
  // Dim night plate: dark base but a real bright subject area
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x11131a:s=640x360:d=1', '-vf', 'drawbox=x=220:y=80:w=200:h=160:c=0xffe9c9:t=fill', '-frames:v', '1', nightPng]);
  // Normal varied frame
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x360:rate=1', '-frames:v', '1', normalPng]);
}, 60000);

beforeEach(async () => {
  paths = studioPaths(join(root, 'studio'));
  await initStudio(paths);
  await filmCreate(paths, 'film_t', { title: 'T', logline: 'L' });
});
afterEach(async () => { await rm(join(root, 'studio'), { recursive: true, force: true }); });

describe('assessImageContent', () => {
  it('fails a black frame with only a header strip (Colossus regression)', async () => {
    const a = await assessImageContent(blackPng);
    expect(a.verdict).toBe('fail');
    expect(a.meanLuma).toBeLessThanOrEqual(15);
    expect(a.brightFraction).toBeLessThanOrEqual(0.01);
    expect(a.reasons.join(' ')).toMatch(/black|uniform/i);
  });
  it('passes a normal varied frame', async () => {
    const a = await assessImageContent(normalPng);
    expect(a.verdict).toBe('pass');
  });
  it('does not fail a dim night plate with a real bright subject', async () => {
    const a = await assessImageContent(nightPng);
    expect(a.verdict).not.toBe('fail');
  });
});

describe('attachImage content gate', () => {
  it('refuses a black sheet and leaves no sheet.png behind', async () => {
    await assetRegister(paths, 'film_t', {
      kind: 'character', assetId: 'char_test',
      descriptor: 'TEST — a person.',
      voice: 'low.', acting: 'still.',
    });
    await expect(attachImage(paths, 'film_t', 'characters', 'char_test', blackPng, 'sheet.png'))
      .rejects.toMatchObject({ code: 'VALIDATION' });
    const dest = join(paths.assetDir('film_t', 'characters', 'char_test'), 'sheet.png');
    await expect(access(dest)).rejects.toThrow();
  });
  it('attaches a normal sheet', async () => {
    await assetRegister(paths, 'film_t', {
      kind: 'character', assetId: 'char_ok',
      descriptor: 'OK — a person.',
      voice: 'low.', acting: 'still.',
    });
    const dest = await attachImage(paths, 'film_t', 'characters', 'char_ok', normalPng, 'sheet.png');
    expect(dest).toContain('sheet.png');
    const a = await assessImageContent(dest);
    expect(a.verdict).toBe('pass');
  });
});
