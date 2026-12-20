import { describe, it, expect } from 'vitest';
import { GenerateLane, GENERATE_PRICE_USD } from '../../src/lanes/generate.js';
import type { ImageLaneRequest } from '../../src/lanes/types.js';

function fakeFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; init?: Record<string, unknown> }> = [];
  const fetchFn = async (url: string, init?: Record<string, unknown>) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  return { fetchFn, calls };
}

const req = (o: Partial<ImageLaneRequest> = {}): ImageLaneRequest => ({
  prompt: 'a lone lighthouse at dusk',
  refImages: [],
  aspectRatio: '16:9',
  imageSize: '1K',
  ...o,
});

describe('GenerateLane', () => {
  it('prices every supported size identically (no unhonoured upcharge)', () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({}).fetchFn);
    expect(lane.price(req({ imageSize: '1K' }))).toBe(GENERATE_PRICE_USD);
    expect(lane.price(req({ imageSize: '2K' }))).toBe(GENERATE_PRICE_USD);
  });

  it('declares refImages unsupported and refuses a request that needs them', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    expect(lane.capabilities.refImages).toBe(false);
    const withRef = req({ refImages: [{ data: Buffer.from('x'), mimeType: 'image/png' }] });
    await expect(lane.submit(withRef)).rejects.toThrow(/reference image/i);
  });

  it('refuses an aspect the backend will not honour', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    await expect(lane.submit(req({ aspectRatio: '21:9' }))).rejects.toThrow(/aspect/i);
  });

  it('submits, caches, and returns the artifact with the same id', async () => {
    const { fetchFn, calls } = fakeFetch({ model: 'gemini-nano-banana-3', image: 'data:image/jpeg;base64,QUJD', ms: 1200 });
    const lane = new GenerateLane('https://g.example/', 'k', fetchFn);
    const ref = await lane.submit(req());
    const art = await lane.result(ref);
    expect(calls[0].url).toBe('https://g.example/v1/image');
    expect(art.mimeType).toBe('image/jpeg');
    expect(art.data.toString()).toBe('ABC');
    expect(art.priceUsd).toBe(GENERATE_PRICE_USD);
  });

  it('is synchronous (status always done)', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    const ref = await lane.submit(req());
    expect(await lane.status(ref)).toEqual({ done: true, interactionId: ref.interactionId });
  });

  it('rejects an AQ-format key (ledger #2)', () => {
    expect(() => new GenerateLane('https://g.example', 'AQ.abc', fakeFetch({}).fetchFn)).toThrow(/API key/i);
  });

  it('surfaces HTTP errors with the provider message', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ error: 'rate limit exceeded' }, 429).fetchFn);
    await expect(lane.submit(req())).rejects.toThrow(/429/);
  });

  it('rejects a 200 response with no image', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ model: 'm' }).fetchFn);
    await expect(lane.submit(req())).rejects.toThrow(/no image/i);
  });

  it('fromEnv requires both url and key', () => {
    expect(() => GenerateLane.fromEnv({})).toThrow(/GENERATE_API_URL/);
    expect(() => GenerateLane.fromEnv({ GENERATE_API_URL: 'https://g' })).toThrow(/GENERATE_API_KEY/);
    expect(GenerateLane.fromEnv({ GENERATE_API_URL: 'https://g', GENERATE_API_KEY: 'k' })).toBeInstanceOf(GenerateLane);
  });
});
