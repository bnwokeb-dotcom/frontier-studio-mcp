// src/store/lighting_bible.ts — the Lighting Contract: one declared look per
// scene, a stable hash, and a measured drift check against the rendered frames.
//
// The contract is declared once (visual_lock_bible) and every later still/clip
// can be measured against it: average luma and chroma from FFmpeg signalstats.
// A drift is named with the contract's own forbidden_shifts vocabulary, so the
// check never invents a defect class the director did not declare.
import { execFile as execFileCb } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { canonicalJson, readJson, withKeyLock, writeJsonAtomic } from './fs.js';
import { errValidation, StudioError } from '../errors.js';
import type { StudioPaths } from './paths.js';
import { assertId } from './film.js';

const execFile = promisify(execFileCb);

export interface LightingContract {
  key_direction: string;
  color_temp_k: number;
  shadow_hardness: string;
  exposure_lock: boolean;
  forbidden_shifts: string[];
}

export interface LightingBibleVersion {
  lighting_hash: string;
  contract: LightingContract;
  created_at: string;
}

export interface LightingBible {
  film_id: string;
  scene_id: string;
  active_hash: string | null;
  versions: LightingBibleVersion[];
  character_refs: string[];
  wardrobe_refs: string[];
  lens_spec?: string;
  updated_at: string;
}

export interface FrameStats {
  yAvg: number;
  uAvg: number;
  vAvg: number;
  yRange: number;
}

/** Stable hash of a contract: key order never matters. */
export function lightingHash(contract: LightingContract): string {
  return `lh_${createHash('sha256').update(canonicalJson(contract)).digest('hex').slice(0, 16)}`;
}

export function validateLightingContract(contract: LightingContract): string[] {
  const errors: string[] = [];
  if (!contract.key_direction?.trim()) errors.push('lighting_contract_incomplete: key_direction');
  if (!Number.isFinite(contract.color_temp_k) || contract.color_temp_k < 1500 || contract.color_temp_k > 12000) {
    errors.push('lighting_contract_incomplete: color_temp_k must be 1500-12000');
  }
  if (!contract.shadow_hardness?.trim()) errors.push('lighting_contract_incomplete: shadow_hardness');
  if (typeof contract.exposure_lock !== 'boolean') errors.push('lighting_contract_incomplete: exposure_lock');
  if (!Array.isArray(contract.forbidden_shifts)) {
    errors.push('lighting_contract_incomplete: forbidden_shifts must be string[]');
  } else {
    for (const s of contract.forbidden_shifts) {
      if (typeof s !== 'string') errors.push(`lighting_contract_incomplete: forbidden shift ${JSON.stringify(s)} is not a string`);
      else if (!LIGHTING_SHIFT_VOCAB.includes(s)) {
        errors.push(`lighting_contract_incomplete: unknown forbidden shift "${s}" (known: ${LIGHTING_SHIFT_VOCAB.join(', ')})`);
      }
    }
  }
  return errors;
}

/** Every shift name the drift check can produce. */
export const LIGHTING_SHIFT_VOCAB = ['day_for_night', 'exposure_shift', 'mixed_color_temp', 'contrast_swing'];

export function lightingBiblePath(paths: StudioPaths, filmId: string, sceneId: string): string {
  return join(paths.filmDir(filmId), 'lighting', `${sceneId}.json`);
}

export async function readLightingBible(
  paths: StudioPaths,
  filmId: string,
  sceneId: string,
): Promise<LightingBible | null> {
  assertId(sceneId, 'scene');
  try {
    return await readJson<LightingBible>(lightingBiblePath(paths, filmId, sceneId));
  } catch (e) {
    if (e instanceof StudioError && e.code === 'NOT_FOUND') return null;
    throw e;
  }
}

export interface WriteLightingInput {
  sceneId: string;
  contract: LightingContract;
  characterRefs?: string[];
  wardrobeRefs?: string[];
  lensSpec?: string;
}

/** Declares (or re-declares) a scene's lighting contract as an immutable version. */
export async function writeLightingBible(
  paths: StudioPaths,
  filmId: string,
  input: WriteLightingInput,
): Promise<{ bible: LightingBible; lighting_hash: string; metadata_uri: string; reused: boolean }> {
  const sceneId = input.sceneId;
  assertId(sceneId, 'scene');
  const errors = validateLightingContract(input.contract);
  if (errors.length > 0) throw errValidation(errors.join('; '), 'fill the lighting contract fields');

  const hash = lightingHash(input.contract);
  return withKeyLock(`${filmId}:${sceneId}`, async () => {
    const bible = (await readLightingBible(paths, filmId, sceneId)) ?? {
      film_id: filmId,
      scene_id: sceneId,
      active_hash: null,
      versions: [],
      character_refs: [],
      wardrobe_refs: [],
      updated_at: new Date().toISOString(),
    };
    const existing = bible.versions.find((v) => v.lighting_hash === hash);
    if (!existing) {
      bible.versions.push({ lighting_hash: hash, contract: input.contract, created_at: new Date().toISOString() });
    }
    bible.active_hash = hash;
    bible.character_refs = input.characterRefs ?? bible.character_refs;
    bible.wardrobe_refs = input.wardrobeRefs ?? bible.wardrobe_refs;
    if (input.lensSpec !== undefined) bible.lens_spec = input.lensSpec;
    bible.updated_at = new Date().toISOString();

    const path = lightingBiblePath(paths, filmId, sceneId);
    await writeJsonAtomic(path, bible);
    return {
      bible,
      lighting_hash: hash,
      metadata_uri: pathToFileURL(path).href,
      reused: Boolean(existing),
    };
  });
}

/** The active contract of a scene, if declared. */
export async function activeLightingContract(
  paths: StudioPaths,
  filmId: string,
  sceneId: string,
): Promise<{ contract: LightingContract; lighting_hash: string } | null> {
  const bible = await readLightingBible(paths, filmId, sceneId);
  if (!bible) return null;
  if (!bible.active_hash) return null;
  const v = bible.versions.find((x) => x.lighting_hash === bible.active_hash);
  if (!v) {
    throw errValidation(
      `lighting bible corruption: active hash "${bible.active_hash}" has no version`,
      're-declare the contract with visual_lock_bible',
    );
  }
  if (lightingHash(v.contract) !== v.lighting_hash) {
    throw errValidation(
      `lighting bible corruption: contract does not match its hash "${v.lighting_hash}"`,
      're-declare the contract with visual_lock_bible',
    );
  }
  return { contract: v.contract, lighting_hash: v.lighting_hash };
}

/** Mean luma/chroma and luma range of a video via FFmpeg signalstats. */
export async function measureFrameStats(videoPath: string): Promise<FrameStats> {
  let text = '';
  try {
    const res = await execFile(
      'ffmpeg',
      ['-hide_banner', '-i', videoPath, '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-'],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    text = String((res as { stdout?: string }).stdout ?? '');
  } catch (err: unknown) {
    const e = err as { stdout?: string; code?: string | number };
    // A truncated capture is a wrong measurement, never a partial one.
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw errValidation(
        `frame statistics capture for ${videoPath} exceeded the buffer`,
        'measure a shorter clip or raise the buffer',
      );
    }
    text = String(e.stdout ?? '');
    if (!text.includes('lavfi.signalstats')) throw err;
  }
  const values = (key: string): number[] =>
    [...text.matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`, 'g'))].map((m) => Number(m[1]));
  const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
  const y = values('YAVG');
  const yMin = values('YMIN');
  const yMax = values('YMAX');
  if (y.length === 0) {
    throw errValidation(
      `could not measure frame statistics: ${videoPath}`,
      'pass a decodable video with at least one frame',
    );
  }
  return {
    yAvg: Number(mean(y).toFixed(2)),
    uAvg: Number(mean(values('UAVG')).toFixed(2)),
    vAvg: Number(mean(values('VAVG')).toFixed(2)),
    yRange: Number((mean(yMax) - mean(yMin)).toFixed(2)),
  };
}

export interface DriftResult {
  passed: boolean;
  shifts: string[];
  deltas: { luma: number; chroma_u: number; chroma_v: number; contrast: number };
}

// Thresholds in signal units: a full-stop luma change, a visible chroma cast,
// and a large contrast swing.
const LUMA_TOL = 12;
const CHROMA_TOL = 8;
const CONTRAST_TOL = 25;

/**
 * Compares a candidate against the baseline (the approved keyframe/plate) and
 * names only the shifts the contract forbids.
 */
export function checkLightingDrift(
  contract: LightingContract,
  baseline: FrameStats,
  candidate: FrameStats,
): DriftResult {
  const luma = candidate.yAvg - baseline.yAvg;
  const chromaU = candidate.uAvg - baseline.uAvg;
  const chromaV = candidate.vAvg - baseline.vAvg;
  const contrast = candidate.yRange - baseline.yRange;
  const deltas = {
    luma: Number(luma.toFixed(2)),
    chroma_u: Number(chromaU.toFixed(2)),
    chroma_v: Number(chromaV.toFixed(2)),
    contrast: Number(contrast.toFixed(2)),
  };
  const forbidden = new Set(contract.forbidden_shifts);
  const shifts: string[] = [];
  const maybe = (name: string, hit: boolean) => {
    if (hit && forbidden.has(name)) shifts.push(name);
  };
  // Thresholds compare the RAW deltas; only the reported values are rounded.
  maybe('day_for_night', luma < -40);
  maybe('exposure_shift', contract.exposure_lock && Math.abs(luma) > LUMA_TOL);
  maybe('mixed_color_temp', Math.abs(chromaU) > CHROMA_TOL || Math.abs(chromaV) > CHROMA_TOL);
  maybe('contrast_swing', Math.abs(contrast) > CONTRAST_TOL);
  return { passed: shifts.length === 0, shifts, deltas };
}
