// test/media/image_compress.test.ts — large first frames are downscaled before upload.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compressImageForUpload } from '../../src/media/image_compress.js';

const execFileAsync = promisify(execFile);

describe('compressImageForUpload', () => {
  let dir: string;
  let bigJpeg: Buffer;
  let bigPortrait: Buffer;

  async function dimsOf(buf: Buffer, path: string): Promise<[number, number]> {
    await writeFile(path, buf);
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path,
    ]);
    const [w, h] = stdout.trim().split(',').map(Number);
    return [w, h];
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fsm-img-test-'));
    const out = join(dir, 'big.jpg');
    await execFileAsync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'mandelbrot=size=1600x900:rate=1',
      '-frames:v', '1', '-q:v', '1', out,
    ]);
    bigJpeg = await readFile(out);
    const portraitOut = join(dir, 'portrait.jpg');
    await execFileAsync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'mandelbrot=size=900x1600:rate=1',
      '-frames:v', '1', '-q:v', '1', portraitOut,
    ]);
    bigPortrait = await readFile(portraitOut);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('downscales a large JPEG to <=1280 wide and shrinks the base64 payload', async () => {
    expect(bigJpeg.length).toBeGreaterThan(150_000);
    const out = await compressImageForUpload({ data: bigJpeg, mimeType: 'image/jpeg' });
    expect(out.mimeType).toBe('image/jpeg');
    expect(out.data.length).toBeLessThan(bigJpeg.length);
    expect(out.data.length).toBeLessThan(150_000);
    // JPEG magic bytes
    expect(out.data[0]).toBe(0xff);
    expect(out.data[1]).toBe(0xd8);
    expect(await dimsOf(out.data, join(dir, 'landscape-out.jpg'))).toEqual([1280, 720]);
  });

  it('bounds the longest side for tall portrait images too', async () => {
    expect(bigPortrait.length).toBeGreaterThan(150_000);
    const out = await compressImageForUpload({ data: bigPortrait, mimeType: 'image/jpeg' });
    expect(out.data.length).toBeLessThan(bigPortrait.length);
    expect(await dimsOf(out.data, join(dir, 'portrait-out.jpg'))).toEqual([720, 1280]);
  });

  it('leaves small images untouched', async () => {
    const small = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const out = await compressImageForUpload({ data: small, mimeType: 'image/jpeg' });
    expect(out.data).toBe(small);
    expect(out.mimeType).toBe('image/jpeg');
  });

  it('leaves non-raster mime types untouched', async () => {
    const big = Buffer.alloc(200_000, 7);
    const out = await compressImageForUpload({ data: big, mimeType: 'application/octet-stream' });
    expect(out.data).toBe(big);
  });
});
