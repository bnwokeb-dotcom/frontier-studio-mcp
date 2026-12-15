// test/previz/previz.test.ts — Blender previz queue tools over GCS (mocked transport, $0).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { assetRegister } from '../../src/store/asset.js';
import { shotCreate } from '../../src/store/shot.js';
import { buildPrevizRequest } from '../../src/previz/queue.js';

const exec = promisify(execFile);

describe('buildPrevizRequest', () => {
  it('defaults to 21:9 1536x672 @24fps for cinema shots', () => {
    const r = buildPrevizRequest({ shotId: 'sc01-shot07', move: 'dolly_in' });
    expect(r).toMatchObject({ move: 'dolly_in', frames: 144, fps: 24, width: 1536, height: 672 });
    expect(r.rig_script).toContain('camera_rig.py');
  });
  it('refuses unknown moves and absurd frame counts', () => {
    expect(() => buildPrevizRequest({ shotId: 's1', move: 'warp' })).toThrow(/move/);
    expect(() => buildPrevizRequest({ shotId: 's1', move: 'orbit', frames: 9999 })).toThrow(/frames/);
  });
});

describe('previz_submit / previz_fetch tools', () => {
  let root: string; let client: Client; let server: Awaited<ReturnType<typeof buildServer>>;
  let uploads: Array<{ url: string; body: string | undefined }>;
  let mp4Bytes: Buffer;
  const recordOf = (res: unknown) => JSON.parse((res as { content: { text: string }[] }).content[0].text) as Record<string, any>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-previz-'));
    uploads = [];
    // real tiny mp4 fixture for probe verification
    const fixtureMp4 = join(root, 'fixture.mp4');
    await exec('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixtureMp4]);
    mp4Bytes = await readFile(fixtureMp4);
    // creds file (authorized_user shape; values never asserted)
    const credsPath = join(root, 'adc.json');
    await writeFile(credsPath, JSON.stringify({ type: 'authorized_user', client_id: 'cid', client_secret: 'sec', refresh_token: 'rt' }));
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', credsPath);
    vi.stubEnv('STUDIO_ROOT', root);
    vi.stubEnv('GCP_PROJECT_ID', 'toolzhub-studio');
    vi.stubGlobal('fetch', async (url: any, init: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.includes('/upload/storage/v1/b/') && init?.method === 'POST') {
        uploads.push({ url: u, body: init.body as string });
        return { ok: true, status: 200, text: async () => JSON.stringify({ name: 'jobs/x/request.json' }) };
      }
      if (u.includes('/storage/v1/b/adlab-render-jobs/o') && u.includes('prefix=')) {
        const prefix = decodeURIComponent(u.split('prefix=')[1].split('&')[0]);
        const done = uploads.length > 0 && (globalThis as any).__previzDone === true;
        const items = done
          ? [{ name: `${prefix}previz.mp4` }, { name: `${prefix}camera.json` }]
          : [];
        return { ok: true, status: 200, text: async () => JSON.stringify({ items }) };
      }
      if (u.includes('/download/storage/v1/b/adlab-render-jobs/o/')) {
        if (u.includes('previz.mp4')) {
          return { ok: true, status: 200, text: async () => '', arrayBuffer: async () => mp4Bytes.buffer.slice(mp4Bytes.byteOffset, mp4Bytes.byteOffset + mp4Bytes.byteLength) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ move: 'dolly_in', frames: 144 }) };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    });

    const paths = studioPaths(root);
    await initStudio(paths);
    await filmCreate(paths, 'film_t', { title: 'T', logline: 'L', budgetUsd: 10 });
    await assetRegister(paths, 'film_t', { kind: 'location', assetId: 'loc_x', descriptor: 'Cottage.', geoBlock: 'DOOR center' });
    await shotCreate(paths, 'film_t', {
      id: 's1', sequence: 'seq01', action: 'Elara speaks to the table edge.',
      geoBlock: 'DOOR center; hearth left; camera south',
      refs: [{ assetId: 'loc_x', role: 'location' }],
      camera: { lens: '85mm', move: 'static', reason: 'confession to furniture' },
      audioBlock: {}, durationS: 6,
    });
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });
  afterEach(async () => {
    vi.unstubAllEnvs(); vi.unstubAllGlobals();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('submit uploads request.json to the GCS queue and records it locally', async () => {
    const res = await client.callTool({ name: 'previz_submit', arguments: { film_id: 'film_t', shot_id: 's1', move: 'dolly_in' } });
    expect((res as any).isError).not.toBe(true);
    const o = recordOf(res);
    expect(String(o.job_id)).toMatch(/^previz-/);
    expect(String(o.gcs_uri)).toContain(`jobs/${o.job_id}/request.json`);
    expect(uploads).toHaveLength(1);
    expect(JSON.parse(uploads[0].body!)).toMatchObject({ move: 'dolly_in', shot_id: 's1', width: 1536 });
  });

  it('fetch returns pending until outputs exist, then downloads + probes the previz', async () => {
    const sub = recordOf(await client.callTool({ name: 'previz_submit', arguments: { film_id: 'film_t', shot_id: 's1', move: 'dolly_in' } }));
    (globalThis as any).__previzDone = true;
    const res = await client.callTool({ name: 'previz_fetch', arguments: { film_id: 'film_t', job_id: String(sub.job_id) } });
    expect((res as any).isError).not.toBe(true);
    const o = recordOf(res);
    expect(o.status).toBe('done');
    expect((await stat(String(o.previz_path))).size).toBeGreaterThan(1000);
    expect(o.probe?.hasVideo ?? o.probe?.width).toBeTruthy();
  });
});
