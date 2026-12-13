// src/media/content_qc.ts — Content QC hard gate for images (spec §18.2).
// Regression source: film_heart_of_colossus sheets were black frames
// (mean luma 9.4, 0% pixels > 40) saved as canonical identity by tools
// that only checked magic bytes and dimensions. This gate measures the
// actual pixels via an FFmpeg 64x64 gray extraction and refuses
// black/uniform frames; dim-but-real plates pass (warn at most).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { errValidation } from '../errors.js';

const execFileAsync = promisify(execFile);

export interface ContentAssessment {
  meanLuma: number; // 0-255
  brightFraction: number; // fraction of pixels with luma > 40
  stdev: number;
  verdict: 'pass' | 'warn' | 'fail';
  reasons: string[];
}

// Thresholds calibrated on the audited corpus (2026-12-12): black sheets
// measure mean ~9.4 with 0% bright; legitimate dim/night plates carry a
// real bright subject area. Fail requires BOTH near-black mean AND
// almost no bright pixels, so a moody-but-real frame cannot trip it.
const FAIL_MEAN_MAX = 15;
const FAIL_BRIGHT_MAX = 0.01;
const WARN_MEAN_MAX = 25;
const UNIFORM_STDEV_MIN = 1.5;

export async function assessImageContent(path: string): Promise<ContentAssessment> {
  let raw: Buffer;
  try {
    const res = await execFileAsync('ffmpeg', [
      '-v', 'error', '-i', path,
      '-vf', 'scale=64:64:force_original_aspect_ratio=decrease,pad=64:64:(ow-iw)/2:(oh-ih)/2,format=gray',
      '-frames:v', '1', '-f', 'rawvideo', '-',
    ], { maxBuffer: 1024 * 1024, encoding: 'buffer' });
    raw = res.stdout as unknown as Buffer;
  } catch (e) {
    throw errValidation(
      `image content unreadable (ffmpeg decode failed for ${path}): ${(e as Error).message}`,
      'supply a decodable PNG/JPEG image before attaching it as a sheet or plate',
    );
  }
  if (raw.length === 0) {
    throw errValidation(
      `image content empty after decode: ${path}`,
      'supply a decodable PNG/JPEG image before attaching it as a sheet or plate',
    );
  }
  let sum = 0; let bright = 0;
  for (const px of raw) { sum += px; if (px > 40) bright += 1; }
  const mean = sum / raw.length;
  let sq = 0;
  for (const px of raw) sq += (px - mean) ** 2;
  const stdev = Math.sqrt(sq / raw.length);
  const brightFraction = bright / raw.length;

  const reasons: string[] = [];
  let verdict: ContentAssessment['verdict'] = 'pass';
  if (mean <= FAIL_MEAN_MAX && brightFraction <= FAIL_BRIGHT_MAX) {
    verdict = 'fail';
    reasons.push(`black frame: mean luma ${mean.toFixed(1)} with only ${(brightFraction * 100).toFixed(2)}% bright pixels`);
  } else if (stdev < UNIFORM_STDEV_MIN) {
    verdict = 'fail';
    reasons.push(`uniform frame: stdev ${stdev.toFixed(2)} — no subject detail`);
  } else if (mean < WARN_MEAN_MAX) {
    verdict = 'warn';
    reasons.push(`dim frame: mean luma ${mean.toFixed(1)} (subject present)`);
  }
  return { meanLuma: mean, brightFraction, stdev, verdict, reasons };
}

/** Throwing form used at write paths: refuses fail verdicts with measurements. */
export async function assertImageContent(path: string, label: string): Promise<ContentAssessment> {
  const a = await assessImageContent(path);
  if (a.verdict === 'fail') {
    throw errValidation(
      `${label} refused by content QC: ${a.reasons.join('; ')} (meanLuma=${a.meanLuma.toFixed(1)}, bright=${(a.brightFraction * 100).toFixed(2)}%, stdev=${a.stdev.toFixed(2)})`,
      'regenerate the image — black or uniform frames are never canonical sheets or plates',
    );
  }
  return a;
}
