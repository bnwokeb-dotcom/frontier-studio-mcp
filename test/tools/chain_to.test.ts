// test/tools/chain_to.test.ts — last-frame end-state plate: chain_to_shot_id
// makes a shot's LAST frame its successor's START plate, so Omni's
// first+last-frame interpolation lands exactly where the next shot begins.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { OmniVideoLane } from '../../src/lanes/omni_video.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

describe('chain_to_shot_id — last-frame end-state plate', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;
  let captured: Array<Record<string, unknown>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-chainto-'));
    captured = [];
    vi.stubEnv('STUDIO_ROOT', root);
    vi.stubEnv('STUDIO_LIVE', '1');

    vi.spyOn(OmniVideoLane, 'fromConfig').mockResolvedValue({
      cameraVocabulary: 'named',
      verifyModel: async () => 'gemini-omni-1.2-flash',
      estimatePrice: () => 0.3475,
      submit: async (req: Record<string, unknown>) => {
        captured.push(req);
        return { jobId: 'job_chain_1' };
      },
      status: async () => ({ status: 'in_progress', progress: 0 }),
      result: async () => ({ data: Buffer.from('x'), costUsd: 0 }),
    } as never);

    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    await client.callTool({
      name: 'film_create',
      arguments: { film_id: 'film_chain', title: 'Chain Test', logline: 'Chain-to test.', budget_usd: 50 },
    });
    await client.callTool({ name: 'film_set_active', arguments: { film_id: 'film_chain' } });
    await client.callTool({
      name: 'asset_register',
      arguments: { kind: 'location', asset_id: 'loc_hearth', descriptor: 'Cold stone hearth.', geo_block: 'Hearth centre.' },
    });
    await mkdir(join(root, 'films', 'film_chain', 'assets', 'locations', 'loc_hearth'), { recursive: true });
    await writeFile(join(root, 'films', 'film_chain', 'assets', 'locations', 'loc_hearth', 'plate.png'), REAL_PNG_BYTES);
    // the successor's staged start plate (refs/shot02_staged.png convention)
    await mkdir(join(root, 'films', 'film_chain', 'refs'), { recursive: true });
    await writeFile(join(root, 'films', 'film_chain', 'refs', 'shot02_staged.png'), REAL_PNG_BYTES);

    await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 'sc01-shot01', sequence: 'seq01', action: 'Elara kneels by the cold hearth.',
        geo_block: 'Hearth centre.', refs: [{ asset_id: 'loc_hearth', role: 'location' }],
        camera: { lens: '50mm', move: 'slow push-in', reason: 'close the pressure' }, duration_s: 5,
      },
    });
    await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 'sc01-shot02', sequence: 'seq01', action: 'Elara looks up at the door.',
        geo_block: 'Hearth centre.', refs: [{ asset_id: 'loc_hearth', role: 'location' }],
        camera: { lens: '85mm', move: 'static hold', reason: 'hold the reaction' }, duration_s: 4,
      },
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('sets lastFrame from the successor staged plate when chain_to_shot_id is given', async () => {
    const res = await client.callTool({
      name: 'render_shot',
      arguments: { shot_id: 'sc01-shot01', lane: 'omni', chain_to_shot_id: 'sc01-shot02', aspect_ratio: '16:9' },
    });
    expect((res as { isError?: boolean }).isError).toBeFalsy();
    expect(captured).toHaveLength(1);
    expect(captured[0].lastFrame).toBeDefined();
    expect((captured[0].lastFrame as { data: Buffer }).data.equals(REAL_PNG_BYTES)).toBe(true);
  });

  it('leaves lastFrame undefined when no chain_to is given (no behaviour change)', async () => {
    const res = await client.callTool({
      name: 'render_shot',
      arguments: { shot_id: 'sc01-shot01', lane: 'omni', aspect_ratio: '16:9' },
    });
    expect((res as { isError?: boolean }).isError).toBeFalsy();
    expect(captured).toHaveLength(1);
    expect(captured[0].lastFrame).toBeUndefined();
  });

  it('refuses an unknown chain_to_shot_id before any spend', async () => {
    const res = await client.callTool({
      name: 'render_shot',
      arguments: { shot_id: 'sc01-shot01', lane: 'omni', chain_to_shot_id: 'sc01-nope' },
    });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect(captured).toHaveLength(0);
  });
});
