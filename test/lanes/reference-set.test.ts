// test/lanes/reference-set.test.ts — Task 8: Omni reference-set rules.
// Docs: up to 6 reference images, max 3 per character, max 2 characters.
import { describe, it, expect } from 'vitest';
import { buildReferenceSet } from '../../src/lanes/reference_set.js';

const img = (assetId: string, role: 'character' | 'location' | 'prop' | 'style') => ({ assetId, role, path: `/refs/${assetId}.png` });

describe('buildReferenceSet', () => {
  it('accepts a legal set: 2 characters x3 refs + location + prop = 6', () => {
    const s = buildReferenceSet([
      img('mara', 'character'), img('mara', 'character'), img('mara', 'character'),
      img('ossari', 'character'), img('ossari', 'character'), img('ossari', 'character'),
    ].slice(0, 3).concat([img('ossari', 'character'), img('dais', 'location'), img('seal', 'prop')]));
    expect(s.images).toHaveLength(6);
    expect(s.characterCount).toBe(2);
  });

  it('refuses more than 6 reference images', () => {
    const refs = Array.from({ length: 7 }, (_, i) => img(`p${i}`, 'prop'));
    expect(() => buildReferenceSet(refs)).toThrow(/6|reference/);
  });

  it('refuses more than 3 images for one character', () => {
    const refs = [img('mara', 'character'), img('mara', 'character'), img('mara', 'character'), img('mara', 'character')];
    expect(() => buildReferenceSet(refs)).toThrow(/3/);
  });

  it('refuses a third distinct character', () => {
    const refs = [img('a', 'character'), img('b', 'character'), img('c', 'character')];
    expect(() => buildReferenceSet(refs)).toThrow(/2|characters/);
  });

  it('carries first/last frame pair through untouched', () => {
    const s = buildReferenceSet([img('mara', 'character')], { firstFramePath: '/refs/first.png', lastFramePath: '/refs/last.png' });
    expect(s.firstFramePath).toBe('/refs/first.png');
    expect(s.lastFramePath).toBe('/refs/last.png');
  });
});
