import { describe, it, expect } from 'vitest';
import { createImageLane } from '../../src/lanes/gemini.js';
import { GenerateLane } from '../../src/lanes/generate.js';

const cfg = { geminiApiKey: 'test-key', studioLive: true } as never;

describe('createImageLane', () => {
  it('returns GenerateLane when IMAGE_LANE=generate', async () => {
    const env = { IMAGE_LANE: 'generate', GENERATE_API_URL: 'https://g.example', GENERATE_API_KEY: 'k' } as never;
    expect(await createImageLane(cfg, env)).toBeInstanceOf(GenerateLane);
  });

  it('defaults to the Gemini lane (no behaviour change)', async () => {
    expect(await createImageLane(cfg, {} as never)).not.toBeInstanceOf(GenerateLane);
  });
});
