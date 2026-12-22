// test/tools/omni_i2v_prompt.test.ts — Omni image-to-video prompt anatomy + lane-specific duration law.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { OmniVideoLane } from '../../src/lanes/omni_video.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

describe('render_shot omni first-frame I2V prompt + 3s law', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;
  let captured: Array<Record<string, unknown>>;
  let firstFramePath: string;

  const rpc = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });
  const isError = (res: unknown) => (res as { isError?: boolean }).isError === true;
  const textOf = (res: unknown) => (res as { content: Array<{ text: string }> }).content[0].text;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-omni-i2v-'));
    captured = [];
    vi.stubEnv('STUDIO_ROOT', root);
    vi.stubEnv('STUDIO_LIVE', '1');

    vi.spyOn(OmniVideoLane, 'fromConfig').mockResolvedValue({
      cameraVocabulary: 'named',
      verifyModel: async () => 'gemini-omni-1.2-flash',
      estimatePrice: () => 0.2778,
      submit: async (req: Record<string, unknown>) => {
        captured.push(req);
        return { jobId: 'job_omni_1', durationS: req.durationS };
      },
      status: async () => ({ status: 'in_progress', progress: 0 }),
      result: async () => ({ data: Buffer.from('x'), costUsd: 0 }),
    } as never);

    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    await rpc('film_create', {
      film_id: 'film_i2v',
      title: 'I2V Test',
      logline: 'Animate a still.',
      budget_usd: 10,
    });
    await rpc('asset_register', {
      kind: 'location',
      asset_id: 'loc_kitchen',
      descriptor: 'Sunlit kitchen table with wildflowers.',
      geo_block: 'Kitchen table centre; window camera-left.',
    });
    await mkdir(join(root, 'refs'), { recursive: true });
    firstFramePath = join(root, 'refs', 'first.png');
    await writeFile(firstFramePath, REAL_PNG_BYTES);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('uses motion-only I2V anatomy when first_frame_path is present (camera movement reaches the prompt)', async () => {
    const created = await rpc('shot_create', {
      id: 's01',
      sequence: 'seq01',
      action: 'The mother pours fresh milk into the glass as her daughter smiles up at her.',
      geo_block: 'Kitchen table centre; window camera-left.',
      refs: [{ asset_id: 'loc_kitchen', role: 'location' }],
      camera_preset: 'orbit_reveal',
      camera: {
        lens: '35mm',
        move: 'starts on a slow push-in, then sweeps into a 180-degree orbit while craning upward',
        reason: 'reveal the warmth of the morning bond',
      },
      duration_s: 4,
    });
    expect(isError(created), textOf(created)).toBe(false);

    const res = await rpc('render_shot', {
      shot_id: 's01',
      lane: 'omni',
      first_frame_path: firstFramePath,
      aspect_ratio: '16:9',
    });
    expect(isError(res), textOf(res)).toBe(false);
    expect(captured).toHaveLength(1);
    const req = captured[0];
    const prompt = req.prompt as string;

    expect(prompt).toContain('Animate the reference frame');
    expect(prompt).toContain('Camera motion: starts on a slow push-in');
    expect(prompt).toContain('Subject animation: The mother pours fresh milk');
    expect(prompt).toContain('Camera movement: orbit 180');
    expect(prompt).toContain('Camera: 35mm');
    // I2V is motion-only: the image carries the subject, so descriptors are not re-described
    expect(prompt).not.toContain('Subject: Sunlit kitchen table');
    expect(prompt).not.toContain('Action:');
    // first frame bytes reach the lane
    expect((req.firstFrame as { data: Buffer }).data.equals(Buffer.from(REAL_PNG_BYTES))).toBe(true);

    // jobs.json keeps the requested duration + quality so a later job_download can
    // price the take even in a fresh process (lane instances do not persist).
    const jobs = JSON.parse(await readFile(join(root, 'films', 'film_i2v', 'jobs.json'), 'utf8'));
    expect(jobs[0]).toMatchObject({
      job_id: 'job_omni_1',
      lane: 'omni',
      requested_duration_s: 4,
      quality: 'standard',
    });
  });

  it('allows 3s duration on the omni lane (lane law 3–15) while vultr keeps 4–15', async () => {
    const created = await rpc('shot_create', {
      id: 's02',
      sequence: 'seq01',
      action: 'The daughter lifts the glass.',
      geo_block: 'Kitchen table centre; window camera-left.',
      refs: [{ asset_id: 'loc_kitchen', role: 'location' }],
      camera_preset: 'push_in',
      duration_s: 3,
    });
    expect(isError(created), textOf(created)).toBe(false);

    const res = await rpc('render_shot', {
      shot_id: 's02',
      lane: 'omni',
      first_frame_path: firstFramePath,
      aspect_ratio: '16:9',
    });
    expect(isError(res), textOf(res)).toBe(false);
    const out = JSON.parse(textOf(res));
    expect(out.duration_s).toBe(3);
    expect(out.real_length_s).toBe(3);
    expect(captured).toHaveLength(1);
    expect(captured[0].durationS).toBe(3);

    const vultr = await rpc('render_shot', {
      shot_id: 's02',
      lane: 'vultr',
      aspect_ratio: '16:9',
    });
    expect(isError(vultr)).toBe(true);
    expect(textOf(vultr)).toContain('4–15');
  });

  it('keeps refs anatomy when falling back to the raw location plate (no explicit frame or chain)', async () => {
    const locDir = join(root, 'films', 'film_i2v', 'assets', 'locations', 'loc_kitchen');
    await writeFile(join(locDir, 'plate.png'), REAL_PNG_BYTES);
    const created = await rpc('shot_create', {
      id: 's03',
      sequence: 'seq01',
      action: 'The mother pours fresh milk into the glass.',
      geo_block: 'Kitchen table centre; window camera-left.',
      refs: [{ asset_id: 'loc_kitchen', role: 'location' }],
      camera_preset: 'push_in',
      duration_s: 4,
    });
    expect(isError(created), textOf(created)).toBe(false);

    const res = await rpc('render_shot', {
      shot_id: 's03',
      lane: 'omni',
      aspect_ratio: '16:9',
    });
    expect(isError(res), textOf(res)).toBe(false);
    expect(captured).toHaveLength(1);
    const prompt = captured[0].prompt as string;
    expect(prompt).toContain('Subject: Sunlit kitchen table');
    expect(prompt).toContain('Action:');
    expect(prompt).not.toContain('Animate the reference frame');
  });
});
