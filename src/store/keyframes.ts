// src/store/keyframes.ts — anchor-first stills.
//
// When a scene declares a Lighting Contract, a shot may not render until an
// approved keyframe still exists for it, and that keyframe must belong to the
// ACTIVE contract version. Approval measures the still and records its stats,
// sha256 and artifact metadata; a later render can be drift-checked against it.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeJsonAtomic } from './fs.js';
import { errValidation, StudioError } from '../errors.js';
import type { StudioPaths } from './paths.js';
import { activeLightingContract, measureFrameStats, type FrameStats } from './lighting_bible.js';
import { registerArtifact } from './artifacts.js';

export interface ApprovedKeyframe {
  shot_id: string;
  scene_id: string;
  lighting_hash: string;
  sha256: string;
  uri: string;
  metadata_uri: string;
  stats: FrameStats;
  approved_at: string;
}

export function keyframePath(paths: StudioPaths, filmId: string, shotId: string): string {
  return join(paths.filmDir(filmId), 'keyframes', `${shotId}.json`);
}

export async function readApprovedKeyframe(
  paths: StudioPaths,
  filmId: string,
  shotId: string,
): Promise<ApprovedKeyframe | null> {
  try {
    return await readJson<ApprovedKeyframe>(keyframePath(paths, filmId, shotId));
  } catch (e) {
    if (e instanceof StudioError && e.code === 'NOT_FOUND') return null;
    throw e;
  }
}

/** Approves a still as the shot's keyframe under the scene's ACTIVE contract. */
export async function approveKeyframe(
  paths: StudioPaths,
  filmId: string,
  shot: { id: string; sequence: string },
  stillPath: string,
): Promise<ApprovedKeyframe> {
  const active = await activeLightingContract(paths, filmId, shot.sequence);
  if (!active) {
    throw errValidation(
      `scene "${shot.sequence}" has no lighting contract`,
      'declare it first with visual_lock_bible, then approve a keyframe',
    );
  }
  const stats = await measureFrameStats(stillPath);
  const sha256 = createHash('sha256').update(await readFile(stillPath)).digest('hex');
  const artifact = await registerArtifact(paths, filmId, stillPath, {
    kind: 'image',
    metadata: { shot_id: shot.id, scene_id: shot.sequence, lighting_hash: active.lighting_hash, role: 'approved_keyframe' },
  });
  const record: ApprovedKeyframe = {
    shot_id: shot.id,
    scene_id: shot.sequence,
    lighting_hash: active.lighting_hash,
    sha256,
    uri: pathToFileURL(stillPath).href,
    metadata_uri: artifact.metadata_uri,
    stats,
    approved_at: new Date().toISOString(),
  };
  await writeJsonAtomic(keyframePath(paths, filmId, shot.id), record);
  return record;
}

export interface AnchorStatus {
  required: boolean;
  keyframe: ApprovedKeyframe | null;
  lighting_hash: string | null;
}

/**
 * Enforces the gate: a shot in a contracted scene renders only on an approved
 * keyframe of the ACTIVE contract version. `allowUnanchored` is the explicit,
 * recorded override for tests and non-anchored exploration.
 */
export async function assertKeyframeAnchor(
  paths: StudioPaths,
  filmId: string,
  shot: { id: string; sequence: string },
  allowUnanchored = false,
): Promise<AnchorStatus> {
  const active = await activeLightingContract(paths, filmId, shot.sequence);
  if (!active) return { required: false, keyframe: null, lighting_hash: null };

  const keyframe = await readApprovedKeyframe(paths, filmId, shot.id);
  if (allowUnanchored) return { required: true, keyframe, lighting_hash: active.lighting_hash };
  if (!keyframe) {
    throw errValidation(
      `shot "${shot.id}" is in a contracted scene (${shot.sequence}) with no approved keyframe`,
      'generate the still, approve it with visual_approve_keyframe, or pass allow_unanchored: true (recorded)',
    );
  }
  if (keyframe.lighting_hash !== active.lighting_hash) {
    throw errValidation(
      `approved keyframe of "${shot.id}" predates the active lighting contract (${keyframe.lighting_hash} != ${active.lighting_hash})`,
      're-approve the keyframe against the active contract with visual_approve_keyframe',
    );
  }
  return { required: true, keyframe, lighting_hash: active.lighting_hash };
}
