import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { shotShow } from '../../src/store/shot.js';
import { studioPaths } from '../../src/store/paths.js';
import { compileRenderPrompt } from '../../src/prompt/render_compile.js';

describe('shot_create camera_preset', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-campreset-'));
    vi.stubEnv('STUDIO_ROOT', root);
    vi.stubEnv('STUDIO_LIVE', '1');
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    await client.callTool({
      name: 'film_create',
      arguments: { film_id: 'film_cam', title: 'Cam Test', logline: 'Camera preset test film.' },
    });
    await client.callTool({ name: 'film_set_active', arguments: { film_id: 'film_cam' } });
    await client.callTool({
      name: 'asset_register',
      arguments: { kind: 'location', asset_id: 'loc_hearth', descriptor: 'Cold stone hearth, grey daylight.', geo_block: 'Hearth centre.' },
    });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('expands camera_preset into the shot camera fields and into the compiled prompt', async () => {
    const created = await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 's01',
        sequence: 'seq01',
        action: 'Elara kneels by the hearth.',
        geo_block: 'Hearth centre.',
        refs: [{ asset_id: 'loc_hearth', role: 'location' }],
        camera_preset: 'orbit_reveal',
        duration_s: 5,
      },
    });
    if ((created as { isError?: boolean }).isError) {
      throw new Error('shot_create failed: ' + JSON.stringify(created));
    }

    const shot = await shotShow(studioPaths(root), 'film_cam', 's01');
    expect(shot.camera.movement).toBe('orbit_180');
    expect(shot.camera.rig).toBe('orbit_rig');
    expect(shot.camera.lens).toBe('35mm');
    expect(shot.camera.move).toBe('orbit 180');

    const compiled = compileRenderPrompt({
      action: shot.action,
      camera: shot.camera,
      mode: 't2v',
    });
    expect(compiled.prompt).toMatch(/Camera movement:.*orbit 180/i);
  });

  it('explicit camera fields override the preset', async () => {
    await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 's02',
        sequence: 'seq01',
        action: 'Elara looks up.',
        geo_block: 'Hearth centre.',
        refs: [{ asset_id: 'loc_hearth', role: 'location' }],
        camera_preset: 'push_in',
        camera: { lens: '85mm', move: 'slow push in', reason: 'close on her eyes' },
        duration_s: 4,
      },
    });
    const shot = await shotShow(studioPaths(root), 'film_cam', 's02');
    expect(shot.camera.lens).toBe('85mm');
    expect(shot.camera.move).toBe('slow push in');
    expect(shot.camera.reason).toBe('close on her eyes');
    // preset still supplies the movement enum the caller did not set
    expect(shot.camera.movement).toBe('dolly_in');
  });

  it('unknown camera_preset is refused as VALIDATION', async () => {
    const r = await client.callTool({
      name: 'shot_create',
      arguments: {
        id: 's03',
        sequence: 'seq01',
        action: 'x',
        geo_block: 'y',
        refs: [{ asset_id: 'loc_hearth', role: 'location' }],
        camera_preset: 'not_a_real_move',
        duration_s: 4,
      },
    });
    expect((r as { isError?: boolean }).isError).toBe(true);
  });
});
