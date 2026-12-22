// test/lanes/omni_video.test.ts — Task 9: Gemini Omni Flash 1.2 lane (fixtures, $0).
import { describe, it, expect } from 'vitest';
import { OmniVideoLane } from '../../src/lanes/omni_video.js';
import type { FetchLike } from '../../src/lanes/types.js';

const CREDS = { type: 'authorized_user', client_id: 'cid', client_secret: 'sec', refresh_token: 'rt' };
const MP4_B64 = Buffer.from('fake-mp4-bytes').toString('base64');

function mockFetch(captured: { bodies: any[] }, completeAfter = 1): FetchLike {
  let polls = 0;
  return async (url, init) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }) };
    }
    if (u.endsWith('/interactions') && init?.method === 'POST') {
      captured.bodies.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_1', status: 'in_progress', object: 'interaction' }) };
    }
    if (u.includes('/interactions/int_1')) {
      polls++;
      if (polls <= completeAfter) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_1', status: 'in_progress', object: 'interaction', steps: [] }) };
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          id: 'int_1', status: 'completed', object: 'interaction',
          usage: { output_tokens_by_modality: [{ modality: 'video', tokens: 28960 }] },
          steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: MP4_B64 }] }],
        }),
      };
    }
    return { ok: false, status: 404, text: async () => 'unexpected url ' + u };
  };
}

const req = (over: Record<string, unknown> = {}) => ({
  prompt: 'A cat and dog play-fight on a rug.',
  durationS: 5, aspectRatio: '16:9', quality: 'standard' as const, ...over,
});

describe('OmniVideoLane pricing (720p lock)', () => {
  it('standard maps to 720p at $0.0695/s token math', () => {
    const lane = new OmniVideoLane('proj', CREDS, mockFetch({ bodies: [] }));
    expect(lane.estimatePrice(req())).toBeCloseTo(0.3475, 3); // 5s * 5792tok * $12/1M
    expect(lane.estimatePrice(req({ quality: 'turbo' }))).toBeCloseTo(0.1159, 3); // 360p
    expect(lane.estimatePrice(req({ quality: '4K' }))).toBeCloseTo(1.0426, 3);
  });
});

describe('OmniVideoLane submit/status/result', () => {
  it('submits text-to-video inline with 720p default and bearer auth', async () => {
    const captured = { bodies: [] as any[] };
    const lane = new OmniVideoLane('proj', CREDS, mockFetch(captured));
    const ref = await lane.submit(req());
    expect(ref.jobId).toBe('int_1');
    const body = captured.bodies[0];
    expect(body.model).toBe('gemini-omni-1.2-flash');
    expect(body.background).toBe(true);
    expect(body.input[0].text).toContain('cat and dog');
    expect(body.response_format).toMatchObject({ type: 'video', delivery: 'inline', aspect_ratio: '16:9', resolution: '720p', duration: '5s' });
  });

  it('sends first frame as image input part', async () => {
    const captured = { bodies: [] as any[] };
    const lane = new OmniVideoLane('proj', CREDS, mockFetch(captured));
    await lane.submit(req({ firstFrame: { data: Buffer.from('png'), mimeType: 'image/png' } }));
    const body = captured.bodies[0];
    expect(body.input[0]).toMatchObject({ type: 'image', mime_type: 'image/png' });
    expect(body.input[1].text).toContain('cat and dog');
  });

  it('polls to completed and prices result from actual usage tokens', async () => {
    const lane = new OmniVideoLane('proj', CREDS, mockFetch({ bodies: [] }, 1));
    const ref = await lane.submit(req());
    expect((await lane.status(ref)).status).toBe('in_progress');
    expect((await lane.status(ref)).status).toBe('completed');
    const art = await lane.result(ref);
    expect(art.data.toString()).toBe('fake-mp4-bytes');
    expect(art.costUsd).toBeCloseTo((28960 / 1_000_000) * 12, 3); // money rounds to 4dp in-lane
  });

  it('sends generation_config.seed when provided (per-sequence consistency law)', async () => {
    const captured = { bodies: [] as any[] };
    const lane = new OmniVideoLane('proj', CREDS, mockFetch(captured));
    await lane.submit(req({ seed: 4242 }));
    expect(captured.bodies[0].generation_config).toMatchObject({ seed: 4242 });
  });

  it('sends reference videos (Blender previz conditioning) as video input parts', async () => {
    const captured = { bodies: [] as any[] };
    const lane = new OmniVideoLane('proj', CREDS, mockFetch(captured));
    await lane.submit(req({ referenceVideos: [{ data: Buffer.from('previz-mp4'), mimeType: 'video/mp4' }] }));
    const body = captured.bodies[0];
    const videoPart = body.input.find((p: any) => p.type === 'video');
    expect(videoPart).toMatchObject({ mime_type: 'video/mp4' });
    expect(Buffer.from(videoPart.data, 'base64').toString()).toBe('previz-mp4');
  });

  it('refuses durations outside 3-15 whole seconds before any token fetch', async () => {
    const lane = new OmniVideoLane('proj', CREDS, mockFetch({ bodies: [] }));
    await expect(lane.submit(req({ durationS: 2 }))).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(lane.submit(req({ durationS: 16 }))).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(lane.submit(req({ durationS: 4.5 }))).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('refuses unsupported aspect ratios honestly (Omni serves 16:9 / 9:16 only)', async () => {
    const lane = new OmniVideoLane('proj', CREDS, mockFetch({ bodies: [] }));
    await expect(lane.submit(req({ aspectRatio: '21:9' }))).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('fallback cost uses the submitted duration + quality, not hardcoded 5s/standard', async () => {
    // Completed payload with NO usage tokens → fallback path.
    const fetchFn: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.endsWith('/interactions')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_fb', status: 'in_progress' }) };
      }
      if (u.includes('/interactions/int_fb')) {
        return {
          ok: true, status: 200,
          text: async () =>
            JSON.stringify({
              id: 'int_fb', status: 'completed',
              steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: MP4_B64 }] }],
            }),
        };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn);
    const ref = await lane.submit(req({ durationS: 4, quality: 'turbo' }));
    const art = await lane.result(ref);
    // 4s × 1931 tok/s × $12/1M = 0.092688 → 0.0927 (not the 5s standard 0.3475)
    expect(art.costUsd).toBeCloseTo(0.0927, 4);
  });

  it('fallback cost uses ref duration/quality when the lane instance is fresh (cross-process job_download)', async () => {
    const fetchFn: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.includes('/interactions/int_fresh')) {
        return {
          ok: true, status: 200,
          text: async () =>
            JSON.stringify({
              id: 'int_fresh', status: 'completed',
              steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: MP4_B64 }] }],
            }),
        };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn);
    const art = await lane.result({ jobId: 'int_fresh', durationS: 4, quality: 'turbo' });
    expect(art.costUsd).toBeCloseTo(0.0927, 4);
  });
});

describe('OmniVideoLane result with reference-video conditioning (regression)', () => {
  it('returns the MODEL OUTPUT video, not the reference video sent as input', async () => {
    const REF_B64 = Buffer.from('reference-previz-input-bytes').toString('base64');
    const OUT_B64 = Buffer.from('model-output-video-bytes').toString('base64');
    const fetchFn: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.includes('/interactions/int_ref')) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            id: 'int_ref', status: 'completed', object: 'interaction',
            usage: { output_tokens_by_modality: [{ modality: 'video', tokens: 20000 }] },
            steps: [
              { type: 'user_input', content: [{ type: 'image', mime_type: 'image/png', data: 'aW1n' }] },
              { type: 'user_input', content: [{ type: 'video', mime_type: 'video/mp4', data: REF_B64 }] },
              { type: 'user_input', content: [{ type: 'text' }] },
              { type: 'thought', content: [] },
              { type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: OUT_B64 }] },
            ],
          }),
        };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn);
    const art = await lane.result({ jobId: 'int_ref' });
    expect(art.data.toString()).toBe('model-output-video-bytes');
  });
});

describe('OmniVideoLane reference images (reference-to-video, official docs 2026-12-21)', () => {
  function captureLane() {
    const captured = { bodies: [] as any[] };
    const fetchFn: FetchLike = async (url, init) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.endsWith('/interactions') && init?.method === 'POST') {
        captured.bodies.push(JSON.parse(String(init.body)));
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_ref', status: 'in_progress', object: 'interaction' }) };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    return { lane: new OmniVideoLane('proj', CREDS, fetchFn), captured };
  }

  const refImg = (label: string) => ({ data: Buffer.from(label), mimeType: 'image/png' });

  it('sends reference images as image parts and sets video_config.task=reference_to_video', async () => {
    const { lane, captured } = captureLane();
    await lane.submit(req({ referenceImages: [refImg('sheet-a'), refImg('plate-b')] }));
    const body = captured.bodies[0];
    const images = body.input.filter((p: any) => p.type === 'image');
    expect(images).toHaveLength(2);
    expect(Buffer.from(images[0].data, 'base64').toString()).toBe('sheet-a');
    expect(images[0].mime_type).toBe('image/png');
    expect(body.generation_config?.video_config?.task).toBe('reference_to_video');
  });

  it('refuses reference images combined with firstFrame/lastFrame (frames-XOR-references)', async () => {
    const { lane } = captureLane();
    await expect(
      lane.submit(req({ referenceImages: [refImg('a')], firstFrame: { data: Buffer.from('f'), mimeType: 'image/png' } })),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      lane.submit(req({ referenceImages: [refImg('a')], lastFrame: { data: Buffer.from('l'), mimeType: 'image/png' } })),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('enforces the 6-image limit (official: up to 6 reference images)', async () => {
    const { lane } = captureLane();
    await expect(
      lane.submit(req({ referenceImages: Array.from({ length: 7 }, (_, i) => refImg('r' + i)) })),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('keeps the seed alongside the reference task (no seed loss)', async () => {
    const { lane, captured } = captureLane();
    await lane.submit(req({ referenceImages: [refImg('a')], seed: 4242 }));
    const body = captured.bodies[0];
    expect(body.generation_config).toMatchObject({ seed: 4242 });
    expect(body.generation_config.video_config.task).toBe('reference_to_video');
  });

  it('leaves the body unchanged when no reference images are given', async () => {
    const { lane, captured } = captureLane();
    await lane.submit(req());
    const body = captured.bodies[0];
    expect(body.generation_config?.video_config).toBeUndefined();
  });
});

describe('OmniVideoLane GCS URI delivery (fast polling, no multi-MB base64)', () => {
  it('requests delivery=uri with gcs_uri when configured, instead of inline base64', async () => {
    const captured = { bodies: [] as any[] };
    const fetchFn: FetchLike = async (url, init) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.endsWith('/interactions') && init?.method === 'POST') {
        captured.bodies.push(JSON.parse(String(init.body)));
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_uri', status: 'in_progress' }) };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn, 'global', undefined, 'gs://toolzhub-studio-omni/omni/');
    await lane.submit(req({ durationS: 4 }));
    const rf = captured.bodies[0].response_format;
    expect(rf.delivery).toBe('uri');
    expect(rf.gcs_uri).toBe('gs://toolzhub-studio-omni/omni/');
    expect(rf).toMatchObject({ type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '4s' });
  });

  it('downloads a gs:// model_output video through the GCS JSON API', async () => {
    const VIDEO = Buffer.from('gcs-video-bytes');
    const calls: Array<{ url: string; auth?: string }> = [];
    const fetchFn: FetchLike = async (url, init) => {
      const u = String(url);
      calls.push({ url: u, auth: init?.headers?.authorization });
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.includes('/interactions/int_uri')) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            id: 'int_uri', status: 'completed', object: 'interaction',
            usage: { output_tokens_by_modality: [{ modality: 'video', tokens: 23168 }] },
            steps: [
              { type: 'user_input', content: [{ type: 'image', mime_type: 'image/jpeg', data: 'aW1n' }] },
              { type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: 'gs://toolzhub-studio-omni/omni/out%201.mp4' }] },
            ],
          }),
        };
      }
      if (u.startsWith('https://storage.googleapis.com/download/storage/v1/b/toolzhub-studio-omni/o/')) {
        return { ok: true, status: 200, arrayBuffer: async () => VIDEO.buffer.slice(VIDEO.byteOffset, VIDEO.byteOffset + VIDEO.byteLength) };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn, 'global', undefined, 'gs://toolzhub-studio-omni/omni/');
    const art = await lane.result({ jobId: 'int_uri', durationS: 4, quality: 'standard' });
    expect(art.data.equals(VIDEO)).toBe(true);
    expect(art.costUsd).toBeCloseTo((23168 / 1_000_000) * 12, 4);
    const gcsCall = calls.find((c) => c.url.includes('storage.googleapis.com/download'));
    expect(gcsCall?.url).toContain('o/omni%2Fout%201.mp4');
    expect(gcsCall?.auth).toBe('Bearer tok');
  });

  it('downloads an https:// output URI directly (signed URL delivery)', async () => {
    const VIDEO = Buffer.from('https-video-bytes');
    const fetchFn: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (u.includes('/interactions/int_https')) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            id: 'int_https', status: 'completed',
            steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: 'https://storage.example.com/out.mp4?sig=abc' }] }],
          }),
        };
      }
      if (u.startsWith('https://storage.example.com/out.mp4')) {
        return { ok: true, status: 200, arrayBuffer: async () => VIDEO.buffer.slice(VIDEO.byteOffset, VIDEO.byteOffset + VIDEO.byteLength) };
      }
      return { ok: false, status: 404, text: async () => 'unexpected ' + u };
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn);
    const art = await lane.result({ jobId: 'int_https', durationS: 4, quality: 'standard' });
    expect(art.data.equals(VIDEO)).toBe(true);
  });

  it('converts fetch timeouts/network errors into structured LANE_DOWN errors', async () => {
    const fetchFn: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
      }
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    };
    const lane = new OmniVideoLane('proj', CREDS, fetchFn);
    await expect(lane.status({ jobId: 'int_timeout' })).rejects.toMatchObject({
      code: 'LANE_DOWN',
      message: expect.stringContaining('timed out'),
    });
  });

  it('fromConfig reads OMNI_FETCH_TIMEOUT_MS from env and rejects a malformed OMNI_GCS_URI', async () => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'fsm-omni-cfg-'));
    try {
      const credsPath = join(dir, 'adc.json');
      await writeFile(credsPath, JSON.stringify(CREDS));
      const cfg = {
        studioRoot: dir,
        gcpProjectId: 'proj',
        googleApplicationCredentials: credsPath,
        studioLive: true,
      };
      const lane = await OmniVideoLane.fromConfig(cfg, mockFetch({ bodies: [] }), { OMNI_FETCH_TIMEOUT_MS: '5000' });
      expect((lane as unknown as { timeoutMs(): number }).timeoutMs()).toBe(5000);
      await expect(
        OmniVideoLane.fromConfig(cfg, mockFetch({ bodies: [] }), { OMNI_GCS_URI: 'https://not-gcs' }),
      ).rejects.toMatchObject({ code: 'VALIDATION' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('compresses a large first frame before upload so every poll body stays small', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const execFileAsync = promisify(execFile);
    const dir = await mkdtemp(join(tmpdir(), 'fsm-omni-first-'));
    try {
      const out = join(dir, 'big.jpg');
      await execFileAsync('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'mandelbrot=size=1600x900:rate=1',
        '-frames:v', '1', '-q:v', '1', out,
      ]);
      const big = await readFile(out);
      expect(big.length).toBeGreaterThan(150_000);
      const captured = { bodies: [] as any[] };
      const fetchFn: FetchLike = async (url, init) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
        }
        if (u.endsWith('/interactions') && init?.method === 'POST') {
          captured.bodies.push(JSON.parse(String(init.body)));
          return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'int_big', status: 'in_progress' }) };
        }
        return { ok: false, status: 404, text: async () => 'unexpected ' + u };
      };
      const lane = new OmniVideoLane('proj', CREDS, fetchFn);
      await lane.submit(req({ firstFrame: { data: big, mimeType: 'image/jpeg' } }));
      const imgPart = captured.bodies[0].input[0];
      expect(imgPart.type).toBe('image');
      expect(imgPart.mime_type).toBe('image/jpeg');
      expect(Buffer.from(imgPart.data, 'base64').length).toBeLessThan(150_000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
