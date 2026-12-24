// test/tools/lane_routing.test.ts — IMAGE_LANE=generate routing across every
// billed image tool (image_generate, character_sheet_build, keyframe_build,
// staging_build, storyboard_build): the ADC-backed Generate API must be the
// lane that is called and the lane that is ledged, and capability truth
// (no reference images) must refuse/fall back BEFORE any spend.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { GENERATE_PRICE_USD } from '../../src/lanes/generate.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

const GENERATE_URL = 'https://generate.example';

interface RecordedCall {
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

let root: string;
let client: Client;
let server: Awaited<ReturnType<typeof buildServer>>;
let calls: RecordedCall[];

const generateBody = JSON.stringify({
  model: 'gemini-nano-banana-3',
  image: `data:image/png;base64,${REAL_PNG_BYTES.toString('base64')}`,
});

function installGenerateFetch() {
  vi.stubGlobal('fetch', async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    calls.push({ url, headers: init?.headers, body: init?.body });
    return { ok: true, status: 200, text: async () => generateBody };
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fsm-lane-routing-'));
  calls = [];
  vi.stubEnv('STUDIO_ROOT', root);
  vi.stubEnv('STUDIO_LIVE', '1');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '');
  vi.stubEnv('IMAGE_LANE', 'generate');
  vi.stubEnv('GENERATE_API_URL', GENERATE_URL);
  vi.stubEnv('GENERATE_API_KEY', 'generate-bearer-key');
  installGenerateFetch();

  server = buildServer({ studioRoot: root });
  client = new Client({ name: 'test-lane-routing', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);

  await rpc('film_create', { film_id: 'film_lane', title: 'Lane', logline: 'Lane routing', budget_usd: 5 });
  await rpc('film_set_active', { film_id: 'film_lane' });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all([client.close(), server.close()]);
  await rm(root, { recursive: true, force: true });
});

function rpc(name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args });
}
const isError = (res: unknown) => (res as { isError?: boolean }).isError === true;
function recordOf(res: unknown): Record<string, unknown> {
  return JSON.parse((res as { content: { text: string }[] }).content[0].text) as Record<string, unknown>;
}
function errorText(res: unknown): string {
  return (res as { content: { text: string }[] }).content[0].text;
}
async function ledgerLines(): Promise<Record<string, unknown>[]> {
  const raw = await readFile(join(root, 'films', 'film_lane', 'ledger.jsonl'), 'utf8');
  return raw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe('IMAGE_LANE=generate routes every billed image tool to the Generate API', () => {
  it('image_generate posts to /v1/image with { prompt } + Bearer key and ledgers lane "generate"', async () => {
    const res = await rpc('image_generate', { prompt: 'a lone lighthouse at dusk' });
    expect(isError(res)).toBe(false);
    const o = recordOf(res);
    expect(o.cost_usd).toBe(GENERATE_PRICE_USD);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GENERATE_URL}/v1/image`);
    expect(calls[0].headers?.Authorization).toBe('Bearer generate-bearer-key');
    expect(JSON.parse(calls[0].body as string)).toEqual({ prompt: 'a lone lighthouse at dusk' });
    const lines = await ledgerLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ tool: 'image_generate', lane: 'generate', cost_usd: GENERATE_PRICE_USD });
  });

  it('image_generate refuses reference images on the generate lane before any fetch', async () => {
    await mkdir(join(root, 'films', 'film_lane', 'refs'), { recursive: true });
    await writeFile(join(root, 'films', 'film_lane', 'refs', 'hero.png'), REAL_PNG_BYTES);
    const res = await rpc('image_generate', {
      prompt: 'hero portrait',
      ref_image_paths: ['refs/hero.png'],
    });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toMatch(/reference images are not supported/i);
    expect(calls).toHaveLength(0);
  });

  it('character_sheet_build uses the generate lane and ledgers "generate"', async () => {
    await rpc('asset_register', {
      kind: 'character', asset_id: 'mara', descriptor: 'A weathered rider in oilskin.', voice: 'low', acting: 'still',
    });
    const res = await rpc('character_sheet_build', { asset_id: 'mara' });
    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GENERATE_URL}/v1/image`);
    const lines = await ledgerLines();
    expect(lines[0]).toMatchObject({ tool: 'character_sheet_build', lane: 'generate', cost_usd: GENERATE_PRICE_USD });
  });

  it('keyframe_build uses the generate lane and ledgers "generate"', async () => {
    await rpc('asset_register', {
      kind: 'location', asset_id: 'docks', descriptor: 'Frozen harbour at dawn.', geo_block: 'Pier east; ice west.',
    });
    const res = await rpc('keyframe_build', { asset_id: 'docks', light_statement: 'cold 5600K skylight' });
    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GENERATE_URL}/v1/image`);
    const lines = await ledgerLines();
    expect(lines[0]).toMatchObject({ tool: 'keyframe_build', lane: 'generate', cost_usd: GENERATE_PRICE_USD });
  });
});

describe('staging_build / storyboard_build with the generate lane (no reference images)', () => {
  async function seedStagingAssets() {
    const paths = studioPaths(root);
    await rpc('asset_register', {
      kind: 'character', asset_id: 'char_a', descriptor: 'Tall rider.', voice: 'low', acting: 'still',
    });
    await rpc('asset_register', {
      kind: 'character', asset_id: 'char_b', descriptor: 'Hooded notary.', voice: 'dry', acting: 'still',
    });
    await rpc('asset_register', {
      kind: 'location', asset_id: 'loc_x', descriptor: 'Flooded chamber.', geo_block: 'Plinth center.',
    });
    await writeFile(join(paths.assetDir('film_lane', 'characters', 'char_a'), 'sheet.png'), REAL_PNG_BYTES);
    await writeFile(join(paths.assetDir('film_lane', 'characters', 'char_b'), 'sheet.png'), REAL_PNG_BYTES);
    await writeFile(join(paths.assetDir('film_lane', 'locations', 'loc_x'), 'plate.png'), REAL_PNG_BYTES);
  }

  const stagingArgs = {
    char_a_id: 'char_a', char_b_id: 'char_b', location_id: 'loc_x',
    light_statement: 'daylight', staging_layout: 'a_left_b_right' as const, scene_action: 'They wait.',
  };

  it('staging_build auto falls back to prompt_only when refs exist on the generate lane', async () => {
    await seedStagingAssets();
    const res = await rpc('staging_build', stagingArgs);
    expect(isError(res)).toBe(false);
    const o = recordOf(res);
    expect(o.mode).toBe('prompt_only');
    expect(o.ref_images_loaded).toHaveLength(3);
    expect(calls).toHaveLength(0);
  });

  it('staging_build explicit mode "gemini" refuses refs on the generate lane before any fetch', async () => {
    await seedStagingAssets();
    const res = await rpc('staging_build', { ...stagingArgs, mode: 'gemini' });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toMatch(/does not support reference images/i);
    expect(calls).toHaveLength(0);
  });

  it('staging_build with no refs uses the generate lane and ledgers "generate"', async () => {
    await rpc('asset_register', {
      kind: 'character', asset_id: 'char_a', descriptor: 'Tall rider.', voice: 'low', acting: 'still',
    });
    await rpc('asset_register', {
      kind: 'character', asset_id: 'char_b', descriptor: 'Hooded notary.', voice: 'dry', acting: 'still',
    });
    await rpc('asset_register', {
      kind: 'location', asset_id: 'loc_x', descriptor: 'Flooded chamber.', geo_block: 'Plinth center.',
    });
    const res = await rpc('staging_build', stagingArgs);
    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GENERATE_URL}/v1/image`);
    const lines = await ledgerLines();
    expect(lines[0]).toMatchObject({ tool: 'staging_build', lane: 'generate', cost_usd: GENERATE_PRICE_USD });
  });

  async function seedShots() {
    await rpc('asset_register', {
      kind: 'location', asset_id: 'loc_x', descriptor: 'Flooded chamber.', geo_block: 'Plinth center.',
    });
    const paths = studioPaths(root);
    await writeFile(join(paths.assetDir('film_lane', 'locations', 'loc_x'), 'plate.png'), REAL_PNG_BYTES);
    for (const n of [1, 2]) {
      await rpc('shot_create', {
        id: `seq01-shot0${n}`, sequence: 'seq01', action: 'A rider crosses the chamber.',
        geo_block: 'Plinth center.', refs: [{ asset_id: 'loc_x', role: 'location' }],
        camera: { lens: '24mm', move: 'static', reason: 'geography' }, duration_s: 5,
      });
    }
  }

  it('storyboard_build auto falls back to prompt_only when refs exist on the generate lane', async () => {
    await seedShots();
    const res = await rpc('storyboard_build', { sequence: 'seq01', slice_panels: false });
    expect(isError(res)).toBe(false);
    const o = recordOf(res);
    expect(o.mode).toBe('prompt_only');
    expect(o.ref_images_loaded).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('storyboard_build explicit mode "gemini" refuses refs on the generate lane before any fetch', async () => {
    await seedShots();
    const res = await rpc('storyboard_build', { sequence: 'seq01', mode: 'gemini' });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toMatch(/does not support reference images/i);
    expect(calls).toHaveLength(0);
  });

  it('storyboard_build with no refs uses the generate lane and ledgers "generate"', async () => {
    await rpc('asset_register', {
      kind: 'prop', asset_id: 'prop_lantern', descriptor: 'A brass storm lantern.',
    });
    for (const n of [1, 2]) {
      await rpc('shot_create', {
        id: `seq01-shot0${n}`, sequence: 'seq01', action: 'A rider crosses the chamber.',
        geo_block: 'Plinth center.', refs: [{ asset_id: 'prop_lantern', role: 'prop' }],
        camera: { lens: '24mm', move: 'static', reason: 'geography' }, duration_s: 5,
      });
    }
    const res = await rpc('storyboard_build', { sequence: 'seq01', slice_panels: false });
    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GENERATE_URL}/v1/image`);
    const lines = await ledgerLines();
    expect(lines[0]).toMatchObject({ tool: 'storyboard_build', lane: 'generate', cost_usd: GENERATE_PRICE_USD });
  });
});
