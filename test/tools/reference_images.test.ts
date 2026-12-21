// test/tools/reference_images.test.ts — reference-to-video wiring:
// render_shot(reference_images: true) loads sheet.png/plate.png from shot.refs
// and passes them to the Omni lane as referenceImages; frames-XOR-references.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { OmniVideoLane } from '../../src/lanes/omni_video.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

describe('render_shot reference_images (reference-to-video)', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;
  let captured: Array<Record<string, unknown>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-refimg-'));
    captured = [];
    vi.stubEnv('STUDIO_ROOT', root);
    vi.stubEnv('STUDIO_LIVE', '1');

    // stub the Omni lane: fromConfig returns a fake lane that captures submit()
    vi.spyOn(OmniVideoLane, 'fromConfig').mockResolvedValue({
      cameraVocabulary: 'named',
      verifyModel: async () => 'gemini-omni-1.2-flash',
      estimatePrice: () => 0.3475,
      submit: async (req: Record<string, unknown>) => {
        captured.push(req);
        return { jobId: 'job_ref_1' };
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
      arguments: { film_id: 'film_ref', title: 'Ref Test', logline: 'Reference image test.', budget_usd: 50 },
    });
    await client.callTool({ name: 'film_set_active', arguments: { film_id: 'film_ref' } });

    await client.callTool({
      name: 'asset_register',
      arguments: { kind: 'character', asset_id: 'char_elara', descriptor: 'Elara, widow, grey wool shawl.', voice: 'low', acting: 'still' },
    });
    await client.callTool({
      name: 'asset_register',
      arguments: { kind: 'location', asset_id: 'loc_hearth', descriptor: 'Cold stone hearth.', geo_block: 'Hearth centre.' },
    });
    // canonical images: sheet.png for characters, plate.png for locations
    await mkdir(join(root, 'films', 'film_ref', 'assets', 'characters', 'char_elara'), { recursive: true });
    await mkdir(join(root, 'films', 'film_ref', 'assets', 'locations', 'loc_hearth'), { recursive: true });
    await writeFile(join(root, 'films', 'film_ref', 'assets', 'characters', 'char_elara', 'sheet.png'), REAL_PNG_BYTES);
    await writeFile(join(root, 'films', 'film_ref', 'assets', 'locations', 'loc_hearth', 'plate.png'), REAL_PNG_BYTES);

    await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 's01',
        sequence: 'seq01',
        action: 'Elara kneels by the cold hearth.',
        geo_block: 'Hearth centre.',
        refs: [
          { asset_id: 'char_elara', role: 'character' },
          { asset_id: 'loc_hearth', role: 'location' },
        ],
        camera: { lens: '50mm', move: 'slow push-in', reason: 'close the pressure' },
        duration_s: 5,
      },
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('loads sheet.png + plate.png and passes referenceImages to the Omni lane', async () => {
    const res = await client.callTool({
      name: 'render_shot',
      arguments: { shot_id: 's01', lane: 'omni', reference_images: true, aspect_ratio: '16:9' },
    });
    expect((res as { isError?: boolean }).isError).toBeFalsy();
    expect(captured).toHaveLength(1);
    const req = captured[0];
    expect(Array.isArray(req.referenceImages)).toBe(true);
    expect((req.referenceImages as unknown[]).length).toBe(2); // one sheet + one plate
    expect(req.firstFrame).toBeUndefined(); // frames-XOR-references
  });

  it('refuses reference_images combined with first_frame_path (XOR)', async () => {
    const res = await client.callTool({
      name: 'render_shot',
      arguments: { shot_id: 's01', lane: 'omni', reference_images: true, first_frame_path: 'refs/staged.png' },
    });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect((res as { content: Array<{ text: string }> }).content[0].text).toMatch(/reference_images cannot be combined/i);
    expect(captured).toHaveLength(0);
  });
});
