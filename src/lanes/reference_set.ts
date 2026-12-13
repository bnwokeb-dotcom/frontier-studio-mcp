// src/lanes/reference_set.ts — Omni reference-set rules (Task 8).
// Official limits (docs fetched 2026-12-12): up to 6 reference images,
// max 3 per character, max 2 characters per request. Pure validation —
// path resolution and byte loading stay with the lane.
import { errValidation } from '../errors.js';

export interface RefImage {
  assetId: string;
  role: 'character' | 'location' | 'prop' | 'style';
  path: string;
}

export interface ReferenceSetOptions {
  firstFramePath?: string;
  lastFramePath?: string;
}

export interface ReferenceSet {
  images: RefImage[];
  characterCount: number;
  firstFramePath?: string;
  lastFramePath?: string;
}

export const MAX_REFERENCE_IMAGES = 6;
export const MAX_REFS_PER_CHARACTER = 3;
export const MAX_CHARACTERS = 2;

export function buildReferenceSet(refs: RefImage[], opts: ReferenceSetOptions = {}): ReferenceSet {
  if (refs.length > MAX_REFERENCE_IMAGES) {
    throw errValidation(
      `reference set has ${refs.length} images (max ${MAX_REFERENCE_IMAGES})`,
      'keep at most 6 reference images: character identity refs first, then location/prop',
    );
  }
  const perCharacter = new Map<string, number>();
  for (const r of refs) {
    if (r.role !== 'character') continue;
    perCharacter.set(r.assetId, (perCharacter.get(r.assetId) ?? 0) + 1);
  }
  for (const [assetId, count] of perCharacter) {
    if (count > MAX_REFS_PER_CHARACTER) {
      throw errValidation(
        `character "${assetId}" has ${count} reference images (max ${MAX_REFS_PER_CHARACTER} per character)`,
        'keep the strongest 3 refs per character: face, full body, costume detail',
      );
    }
  }
  if (perCharacter.size > MAX_CHARACTERS) {
    throw errValidation(
      `reference set carries ${perCharacter.size} characters (max ${MAX_CHARACTERS})`,
      'stage at most 2 characters per render; re-anchor the third in a connected cut',
    );
  }
  return {
    images: refs,
    characterCount: perCharacter.size,
    firstFramePath: opts.firstFramePath,
    lastFramePath: opts.lastFramePath,
  };
}
