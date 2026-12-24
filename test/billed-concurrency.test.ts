import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmCreate } from '../src/store/film.js';
import { studioPaths } from '../src/store/paths.js';
import { runBilledTake } from '../src/tools/billed.js';
import type { ImageLane, ImageLaneRequest } from '../src/lanes/types.js';

it('does not submit two concurrent paid takes that together exceed the budget', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fsm-budget-race-'));
  try {
    await filmCreate(studioPaths(root), 'film_race', { title: 'Race', logline: 'Budget test', budgetUsd: 1 });
    let submitted = 0;
    const lane: ImageLane = {
      name: 'gemini',
      cameraVocabulary: 'prose',
      price: () => 0.75,
      submit: async () => { submitted++; await new Promise(resolve => setTimeout(resolve, 100)); return { interactionId: 'test' }; },
      status: async () => ({ done: true, interactionId: 'test' }),
      result: async () => ({ data: Buffer.from('test'), mimeType: 'image/png', interactionId: 'test', priceUsd: 0.75 }),
    };
    const request: ImageLaneRequest = { prompt: 'test', refImages: [], aspectRatio: '16:9', imageSize: '1K' };
    const run = () => runBilledTake({ studioRoot: root, filmId: 'film_race', tool: 'test', lane, request, writeArtifact: async () => 'test.png' });
    const results = await Promise.allSettled([run(), run()]);
    expect(submitted).toBe(1);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
