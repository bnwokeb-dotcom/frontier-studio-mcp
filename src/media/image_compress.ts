// src/media/image_compress.ts — shrink large raster payloads before upload.
//
// Omni's Interactions API echoes the input image back as base64 in every GET
// poll response. A 757KB JPEG becomes ~1MB of base64, and the API streams at
// ~30-50KB/s, so a single poll can take 30s+. Downscaling the frame so its
// longest side is <=1280 (JPEG) cuts the poll body by 6-10x.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);

export interface ImagePayload {
  data: Buffer;
  mimeType: string;
}

export interface CompressOptions {
  /** Downscale only when the longest side exceeds this (default 1280). */
  maxWidth?: number;
  /** ffmpeg JPEG quality (2 = best, 5 = smaller; default 4). */
  quality?: number;
  /** Images at or below this byte size pass through untouched (default 150KB). */
  thresholdBytes?: number;
}

const RASTER_MIME = /^image\/(jpeg|jpg|png|webp)$/i;

export async function compressImageForUpload(
  img: ImagePayload,
  opts: CompressOptions = {},
): Promise<ImagePayload> {
  const threshold = opts.thresholdBytes ?? 150_000;
  if (img.data.length <= threshold) return img;
  if (!RASTER_MIME.test(img.mimeType)) return img;

  const maxWidth = opts.maxWidth ?? 1280;
  const quality = opts.quality ?? 4;
  const dir = await mkdtemp(join(tmpdir(), 'fsm-img-'));
  try {
    const inPath = join(dir, 'in');
    const outPath = join(dir, 'out.jpg');
    await writeFile(inPath, img.data);
    // Bound the longest side (landscape or portrait) and keep both dimensions even.
    const filter = `scale='if(gte(iw,ih),min(${maxWidth},iw),-2)':'if(gte(iw,ih),-2,min(${maxWidth},ih))'`;
    await execFileAsync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', inPath,
      '-vf', filter,
      '-q:v', String(quality),
      outPath,
    ], { timeout: 15_000 });
    const out = await readFile(outPath);
    if (out.length === 0 || out.length >= img.data.length) return img;
    return { data: out, mimeType: 'image/jpeg' };
  } catch {
    // Fail open: the original frame is still valid input.
    return img;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
