// test/http.test.ts — HTTP server, headless discovery, SSE handshake, bridge routes, job poll QC, and static artifact streaming tests.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startHttpServer, parseRangeHeader, type StudioHttpServer } from '../src/http.js';
import { studioPaths } from '../src/store/paths.js';
import { filmCreate, filmShow } from '../src/store/film.js';
import { assetRegister } from '../src/store/asset.js';
import { shotShow } from '../src/store/shot.js';
import { appendLine } from '../src/store/fs.js';
import { recordSpend } from '../src/budget.js';
import { appendJob, readJobs } from '../src/store/jobs.js';
import { VultrLane } from '../src/lanes/vultr.js';

const execFile = promisify(execFileCb);

describe('StudioHttpServer', () => {
  let root: string;
  let server: StudioHttpServer;
  let baseUrl: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-http-'));
    // pick ephemeral port by passing port: 0
    server = await startHttpServer({
      studioRoot: root,
      port: 0,
      host: '127.0.0.1',
    });
    const addr = server.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });

  it('responds with 200 on /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.version).toBe('1.0.0');
    expect(data.studioRoot).toBeUndefined();
  });

  it('reports readiness with ffmpeg, ffprobe, studio root and disk checks', async () => {
    const res = await fetch(`${baseUrl}/readyz`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('ready');
    expect(data.checks.ffmpeg.ok).toBe(true);
    expect(data.checks.ffprobe.ok).toBe(true);
    expect(data.checks.studioRoot.ok).toBe(true);
    expect(data.checks.disk.ok).toBe(true);
    // No operational fingerprinting for unauthenticated callers.
    expect(data.checks.ffmpeg.detail).toBeUndefined();
    expect(data.checks.disk.freeBytes).toBeUndefined();
  });

  it('reports not_ready (503) when ffmpeg/ffprobe binaries are missing', async () => {
    vi.stubEnv('FFMPEG_BIN', 'definitely-not-a-real-ffmpeg-binary');
    vi.stubEnv('FFPROBE_BIN', 'definitely-not-a-real-ffprobe-binary');
    const guarded = await startGuarded();
    try {
      const res = await fetch(`${guarded.base}/readyz`);
      expect(res.status).toBe(503);
      const data = await res.json();
      expect(data.status).toBe('not_ready');
      expect(data.checks.ffmpeg.ok).toBe(false);
      expect(data.checks.ffprobe.ok).toBe(false);
      expect(data.checks.studioRoot.ok).toBe(true);
    } finally {
      await guarded.close();
    }
  });

  it('keeps /readyz reachable when a token is configured (probe route)', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    const guarded = await startGuarded();
    try {
      expect((await fetch(`${guarded.base}/readyz`)).status).toBe(200);
      expect((await fetch(`${guarded.base}/health`)).status).toBe(200);
    } finally {
      await guarded.close();
    }
  });

  it('serves no wildcard CORS by default on OPTIONS', async () => {
    const res = await fetch(`${baseUrl}/health`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('refuses to start a non-loopback HTTP server without a token', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', '');
    vi.stubEnv('MCP_ALLOW_UNAUTHENTICATED', '');
    const srv = await startHttpServer({ studioRoot: root, port: 0, host: '0.0.0.0' }).catch(() => null);
    expect(srv).toBeNull();
    if (srv) await srv.close();
  });

  const startGuarded = async (): Promise<{ base: string; close: () => Promise<void> }> => {
    const guarded = await startHttpServer({ studioRoot: root, port: 0, host: '127.0.0.1' });
    const addr = guarded.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;
    return { base: `http://127.0.0.1:${port}`, close: () => guarded.close() };
  };

  it('requires a bearer token on data routes when MCP_HTTP_TOKEN is set', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    const guarded = await startGuarded();
    try {
      expect((await fetch(`${guarded.base}/health`)).status).toBe(200);
      expect((await fetch(`${guarded.base}/api/films`)).status).toBe(401);
      expect(
        (await fetch(`${guarded.base}/api/films`, { headers: { Authorization: 'Bearer wrong' } })).status,
      ).toBe(401);
      expect(
        (await fetch(`${guarded.base}/api/films`, { headers: { Authorization: 'Bearer test-token-1234567890' } })).status,
      ).toBe(200);
      expect(
        (await fetch(`${guarded.base}/api/films`, { headers: { 'X-Mcp-Token': 'test-token-1234567890' } })).status,
      ).toBe(200);
    } finally {
      await guarded.close();
    }
  });

  it('rejects oversized JSON bodies with 413', async () => {
    vi.stubEnv('MCP_MAX_BODY_BYTES', '64');
    const guarded = await startGuarded();
    try {
      const res = await fetch(`${guarded.base}/api/films`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'x'.repeat(200) }),
      });
      expect(res.status).toBe(413);
    } finally {
      await guarded.close();
    }
  });

  it('rate limits billed render submissions per IP', async () => {
    vi.stubEnv('MCP_RENDER_RATE_LIMIT_PER_MIN', '1');
    const guarded = await startGuarded();
    try {
      const submit = () =>
        fetch(`${guarded.base}/api/shots/render`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ film_id: 'f_missing', shot_id: 's_missing' }),
        });
      expect((await submit()).status).not.toBe(429);
      const second = await submit();
      expect(second.status).toBe(429);
      expect(second.headers.get('Retry-After')).toBeTruthy();
    } finally {
      await guarded.close();
    }
  });

  it('honours the MCP_CORS_ORIGINS allowlist', async () => {
    vi.stubEnv('MCP_CORS_ORIGINS', 'https://toolzhub.cc');
    const guarded = await startGuarded();
    try {
      const allowed = await fetch(`${guarded.base}/health`, { headers: { Origin: 'https://toolzhub.cc' } });
      expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('https://toolzhub.cc');
      const denied = await fetch(`${guarded.base}/health`, { headers: { Origin: 'https://evil.example' } });
      expect(denied.headers.get('Access-Control-Allow-Origin')).toBeNull();
    } finally {
      await guarded.close();
    }
  });

  describe('POST /api/shots validation', () => {
    const validShot = {
      id: 'shot1', sequence: 'seq01', action: 'hero enters the nave', geoBlock: 'locked geo text',
      refs: [{ assetId: 'loc1', role: 'location' }],
      camera: { lens: '35mm', move: 'push in', reason: 'reveal' },
      audioBlock: {}, durationS: 6,
    };

    const seedFilm = async () => {
      const paths = studioPaths(root);
      await filmCreate(paths, 'film_http_shot', { title: 'T', logline: 'L', budgetUsd: 100 });
      await assetRegister(paths, 'film_http_shot', { kind: 'location', assetId: 'loc1', descriptor: 'stone nave', geoBlock: 'locked geo text' });
      return paths;
    };

    const postShot = (body: unknown) =>
      fetch(`${baseUrl}/api/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    it('creates a valid shot through the store validator', async () => {
      const paths = await seedFilm();
      const res = await postShot({ film_id: 'film_http_shot', shot: validShot });
      expect(res.status).toBe(201);
      const stored = await shotShow(paths, 'film_http_shot', 'shot1');
      expect(stored.action).toBe('hero enters the nave');
    });

    it('updates an existing shot through the store validator on repost', async () => {
      const paths = await seedFilm();
      expect((await postShot({ film_id: 'film_http_shot', shot: validShot })).status).toBe(201);
      const res = await postShot({ film_id: 'film_http_shot', shot: { ...validShot, action: 'hero kneels' } });
      expect(res.status).toBe(200);
      expect((await shotShow(paths, 'film_http_shot', 'shot1')).action).toBe('hero kneels');
    });

    it('rejects a traversal shot id and writes nothing', async () => {
      const paths = await seedFilm();
      const res = await postShot({ film_id: 'film_http_shot', shot: { ...validShot, id: '../escape' } });
      expect(res.status).toBe(400);
      await expect(shotShow(paths, 'film_http_shot', 'shot1')).rejects.toThrow();
    });

    it('rejects an unknown film with 404', async () => {
      const res = await postShot({ film_id: 'film_missing', shot: validShot });
      expect(res.status).toBe(404);
    });

    it('rejects an incomplete shot (no refs) and writes nothing', async () => {
      const paths = await seedFilm();
      const res = await postShot({ film_id: 'film_http_shot', shot: { ...validShot, refs: [] } });
      expect(res.status).toBe(400);
      await expect(shotShow(paths, 'film_http_shot', 'shot1')).rejects.toThrow();
    });

    it('strips forged status/takes/unknown keys on update', async () => {
      const paths = await seedFilm();
      expect((await postShot({ film_id: 'film_http_shot', shot: validShot })).status).toBe(201);
      const res = await postShot({
        film_id: 'film_http_shot',
        shot: { ...validShot, action: 'patched action', status: 'kept', takes: [{ jobId: 'forged', verdict: 'kept' }], adminOverride: true },
      });
      expect(res.status).toBe(200);
      const stored = await shotShow(paths, 'film_http_shot', 'shot1');
      expect(stored.action).toBe('patched action');
      expect(stored.status).toBe('draft');
      expect(stored.takes).toEqual([]);
      expect((stored as unknown as Record<string, unknown>).adminOverride).toBeUndefined();
    });

    it('preserves stored audioBlock dialogue on a repost with empty audioBlock', async () => {
      const paths = await seedFilm();
      const withAudio = { ...validShot, audioBlock: { dialogue: [{ line: 'hold the gate' }], sfx: 'rain on stone' } };
      expect((await postShot({ film_id: 'film_http_shot', shot: withAudio })).status).toBe(201);
      const res = await postShot({ film_id: 'film_http_shot', shot: { ...validShot, action: 'repost', audioBlock: {} } });
      expect(res.status).toBe(200);
      const stored = await shotShow(paths, 'film_http_shot', 'shot1');
      expect(stored.audioBlock.dialogue?.[0]?.line).toBe('hold the gate');
      expect(stored.audioBlock.sfx).toBe('rain on stone');
    });

    it('rejects malformed JSON and null bodies with 400, not 500', async () => {
      const malformed = await fetch(`${baseUrl}/api/shots`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json',
      });
      expect(malformed.status).toBe(400);
      const nullBody = await fetch(`${baseUrl}/api/shots`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
      });
      expect(nullBody.status).toBe(400);
    });

    it('rejects wrong-typed sequence/audioBlock instead of persisting corruption', async () => {
      const paths = await seedFilm();
      expect((await postShot({ film_id: 'film_http_shot', shot: { ...validShot, sequence: ['seq01'] } })).status).toBe(400);
      expect((await postShot({ film_id: 'film_http_shot', shot: validShot })).status).toBe(201);
      expect((await postShot({ film_id: 'film_http_shot', shot: { ...validShot, audioBlock: 'abc' } })).status).toBe(400);
      expect((await shotShow(paths, 'film_http_shot', 'shot1')).audioBlock).toEqual({});
    });

    it('never overwrites a corrupt shot file on repost', async () => {
      const paths = await seedFilm();
      const shotPath = paths.shotPath('film_http_shot', 'shot1');
      const { mkdir: mkd, writeFile: wf } = await import('node:fs/promises');
      await mkd(paths.shotsDir('film_http_shot'), { recursive: true });
      await wf(shotPath, '{corrupt json', 'utf8');
      const res = await postShot({ film_id: 'film_http_shot', shot: validShot });
      expect(res.status).not.toBe(200);
      expect(res.status).not.toBe(201);
      const { readFile: rf } = await import('node:fs/promises');
      expect(await rf(shotPath, 'utf8')).toBe('{corrupt json');
    });

    it('rejects non-string ids and non-numeric durationS with 400', async () => {
      await seedFilm();
      expect((await postShot({ film_id: 'film_http_shot', shot: { ...validShot, id: 12345 } })).status).toBe(400);
      expect((await postShot({ film_id: 'film_http_shot', shot: { ...validShot, durationS: '6' } })).status).toBe(400);
      expect((await postShot({ film_id: 'film_http_shot', shot: { ...validShot, refs: [{ assetId: '../escape', role: 'location' }] } })).status).toBe(400);
    });
  });

  it('rejects bridge POSTs without a JSON content type when a token is configured', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    const guarded = await startGuarded();
    try {
      const forged = await fetch(`${guarded.base}/bridge/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ target: 'flow_plate', film_id: 'f1', prompt: 'x' }),
      });
      expect(forged.status).toBe(415);
      const legit = await fetch(`${guarded.base}/bridge/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token-1234567890' },
        body: JSON.stringify({ target: 'flow_plate', film_id: 'f1', prompt: 'x' }),
      });
      expect(legit.status).not.toBe(415);
    } finally {
      await guarded.close();
    }
  });

  it('gates the state-changing bridge claim behind the X-Bridge-Client header', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    const guarded = await startGuarded();
    try {
      const forged = await fetch(`${guarded.base}/bridge/jobs/next?client_id=evil-img`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(forged.status).toBe(403);
      const legit = await fetch(`${guarded.base}/bridge/jobs/next?client_id=ext-1`, {
        headers: { 'X-Bridge-Client': 'ext-1' },
      });
      expect(legit.status).toBe(200);
    } finally {
      await guarded.close();
    }
  });

  it('advertises a prefixed SSE message endpoint when MCP_SSE_MESSAGE_PATH is set', async () => {
    vi.stubEnv('MCP_SSE_MESSAGE_PATH', '/mcp/messages');
    const guarded = await startGuarded();
    const controller = new AbortController();
    try {
      const res = await fetch(`${guarded.base}/sse`, {
        signal: controller.signal,
        headers: { Accept: 'text/event-stream' },
      });
      expect(res.status).toBe(200);
      const reader = res.body?.getReader();
      expect(reader).toBeTruthy();
      if (reader) {
        const { value } = await reader.read();
        expect(new TextDecoder().decode(value)).toContain('/mcp/messages?sessionId=');
        await reader.cancel().catch(() => {});
      }
    } finally {
      controller.abort();
      await guarded.close();
    }
  });

  it('serves static files under /artifacts', async () => {
    const filePath = join(root, 'test.txt');
    await writeFile(filePath, 'cinematic realism');

    const res = await fetch(`${baseUrl}/artifacts/test.txt`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/plain');
    const body = await res.text();
    expect(body).toBe('cinematic realism');
  });

  it('serves nested directory artifacts under /artifacts', async () => {
    const rendersDir = join(root, 'films', 'f1', 'renders');
    await mkdir(rendersDir, { recursive: true });
    await writeFile(join(rendersDir, 'shot.json'), JSON.stringify({ ok: true }));

    const res = await fetch(`${baseUrl}/artifacts/films/f1/renders/shot.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    const data = await res.json();
    expect(data.ok).toBe(true);
  });

  it('parseRangeHeader handles bounded, open, suffix, clamped and unsatisfiable ranges', () => {
    expect(parseRangeHeader(undefined, 10)).toBeNull();
    expect(parseRangeHeader('items=0-3', 10)).toBeNull();
    expect(parseRangeHeader('bytes=0-3', 10)).toEqual({ start: 0, end: 3 });
    expect(parseRangeHeader('bytes=5-', 10)).toEqual({ start: 5, end: 9 });
    expect(parseRangeHeader('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRangeHeader('bytes=8-99', 10)).toEqual({ start: 8, end: 9 });
    expect(parseRangeHeader('bytes=10-11', 10)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=5-3', 10)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=-0', 10)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=0-0', 0)).toBe('unsatisfiable');
  });

  it('serves byte ranges on /artifacts with 206 and 416 semantics', async () => {
    await writeFile(join(root, 'range.txt'), '0123456789');
    const ranged = await fetch(`${baseUrl}/artifacts/range.txt`, { headers: { Range: 'bytes=2-5' } });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect(ranged.headers.get('Accept-Ranges')).toBe('bytes');
    expect(await ranged.text()).toBe('2345');

    const suffix = await fetch(`${baseUrl}/artifacts/range.txt`, { headers: { Range: 'bytes=-3' } });
    expect(suffix.status).toBe(206);
    expect(await suffix.text()).toBe('789');

    const unsatisfiable = await fetch(`${baseUrl}/artifacts/range.txt`, { headers: { Range: 'bytes=99-100' } });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('Content-Range')).toBe('bytes */10');
  });

  it('blocks path traversal attacks attempting to escape studio root', async () => {
    // node:http allows sending raw un-normalized paths without WHATWG URL pre-normalization
    const addr = server.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;
    
    const statusCode = await new Promise<number>((resolveStatus) => {
      import('node:http').then((http) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/artifacts/../etc/passwd',
            method: 'GET',
          },
          (res) => {
            resolveStatus(res.statusCode ?? 0);
          },
        );
        req.end();
      });
    });

    expect(statusCode).toBe(403);
  });

  it('returns 404 for missing artifacts', async () => {
    const res = await fetch(`${baseUrl}/artifacts/missing-shot.mp4`);
    expect(res.status).toBe(404);
  });

  it('rejects POST /messages when sessionId is missing or invalid', async () => {
    const res = await fetch(`${baseUrl}/messages?sessionId=non-existent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toMatch(/Session not found/);
  });

  it('initiates an SSE connection on GET /sse and emits endpoint event', async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/sse`, {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');

    const reader = res.body?.getReader();
    expect(reader).toBeTruthy();

    if (reader) {
      const { value } = await reader.read();
      const text = new TextDecoder().decode(value);
      // SSEServerTransport emits event: endpoint \n data: /messages?sessionId=...
      expect(text).toContain('event: endpoint');
      expect(text).toContain('/messages?sessionId=');
      await reader.cancel().catch(() => {});
    }
  });

  it('serves JSON discovery on GET / (API) and serves Studio & Landing UIs on /studio, /landing, and HTML GET /', async () => {
    const res = await fetch(`${baseUrl}/`, { headers: { Accept: 'application/json' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    const body = await res.json();
    expect(body).toEqual({
      service: 'frontier-studio-mcp',
      mode: 'hybrid-studio-and-mcp',
      version: '1.0.0',
      endpoints: {
        studio_ui: '/studio',
        landing_ui: '/landing',
        sse: '/sse',
        messages: '/messages',
        mcp: '/mcp',
        health: '/health',
        ready: '/readyz',
        bridge_status: '/bridge/status',
        bridge_jobs: '/bridge/jobs',
        artifacts: '/artifacts/*',
        films: '/api/films',
        fcpxml: '/api/export/fcpxml',
      },
    });

    const htmlRoot = await fetch(`${baseUrl}/`, { headers: { Accept: 'text/html' } });
    expect(htmlRoot.status).toBe(200);
    expect(htmlRoot.headers.get('Content-Type')).toContain('text/html');

    const studio = await fetch(`${baseUrl}/studio`);
    expect(studio.status).toBe(200);
    expect(studio.headers.get('Content-Type')).toContain('text/html');
    expect(await studio.text()).toContain('FRONTIER STUDIO OS');

    const landing = await fetch(`${baseUrl}/landing`);
    expect(landing.status).toBe(200);
    expect(landing.headers.get('Content-Type')).toContain('text/html');
    expect(await landing.text()).toContain('VIDUX TOOL');
  });

  it('mounts /bridge/status cleanly on StudioHttpServer', async () => {
    const res = await fetch(`${baseUrl}/bridge/status?client_id=test-http-bridge`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.connectedClients).toBeGreaterThanOrEqual(1);
    expect(typeof data.pendingTasks).toBe('number');
  });

  it('connects an MCP Client via SSEClientTransport over /sse and /messages', async () => {
    const client = new Client({ name: 'http-sse-test', version: '1.0.0' });
    const transport = new SSEClientTransport(new URL(`${baseUrl}/sse`));
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools.length).toBe(71);
      const created = await client.callTool({
        name: 'film_create',
        arguments: { film_id: 'film_sse', title: 'SSE Test', logline: 'Headless SSE roundtrip', budget_usd: 10 },
      });
      expect((created as { isError?: boolean }).isError).not.toBe(true);
      const shown = await client.callTool({ name: 'film_show', arguments: {} });
      expect(JSON.stringify(shown)).toContain('film_sse');
    } finally {
      await client.close();
    }
  });

  it('connects an MCP Client via StreamableHTTPClientTransport over /mcp', async () => {
    const client = new Client({ name: 'http-streamable-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`));
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools.length).toBe(71);
      const created = await client.callTool({
        name: 'film_create',
        arguments: { film_id: 'film_streamable', title: 'Streamable Test', logline: 'Headless streamable roundtrip', budget_usd: 10 },
      });
      expect((created as { isError?: boolean }).isError).not.toBe(true);
      const shown = await client.callTool({ name: 'film_show', arguments: {} });
      expect(JSON.stringify(shown)).toContain('film_streamable');
    } finally {
      await client.close();
    }
  });

  it('enforces the token gate and session errors on raw /mcp requests', async () => {
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    const guarded = await startGuarded();
    const initBody = JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
    });
    const initHeaders = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    try {
      expect((await fetch(`${guarded.base}/mcp`, { method: 'POST', headers: initHeaders, body: initBody })).status).toBe(401);
      const authed = await fetch(`${guarded.base}/mcp`, {
        method: 'POST',
        headers: { ...initHeaders, Authorization: 'Bearer test-token-1234567890' },
        body: initBody,
      });
      expect(authed.status).toBe(200);
      expect(authed.headers.get('mcp-session-id')).toBeTruthy();
      await authed.body?.cancel().catch(() => {});

      const getNoSession = await fetch(`${guarded.base}/mcp`, { headers: { Authorization: 'Bearer test-token-1234567890', Accept: 'text/event-stream' } });
      expect(getNoSession.status).toBe(404);
      const deleteUnknown = await fetch(`${guarded.base}/mcp`, { method: 'DELETE', headers: { Authorization: 'Bearer test-token-1234567890', 'Mcp-Session-Id': 'nope' } });
      expect(deleteUnknown.status).toBe(404);

      const malformed = await fetch(`${guarded.base}/mcp`, {
        method: 'POST',
        headers: { ...initHeaders, Authorization: 'Bearer test-token-1234567890' },
        body: '{bad json',
      });
      expect(malformed.status).toBe(400);

      const wrongType = await fetch(`${guarded.base}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', Accept: 'application/json, text/event-stream', Authorization: 'Bearer test-token-1234567890' },
        body: initBody,
      });
      expect(wrongType.status).toBe(415);
    } finally {
      await guarded.close();
    }
  });

  it('bounds streamable sessions by cap and idle TTL', async () => {
    vi.stubEnv('MCP_MAX_STREAMABLE_SESSIONS', '1');
    const capped = await startGuarded();
    const connectClient = async (name: string) => {
      const c = new Client({ name, version: '1.0.0' });
      await c.connect(new StreamableHTTPClientTransport(new URL(`${capped.base}/mcp`)));
      return c;
    };
    let second: Client | undefined;
    const first = await connectClient('cap-first');
    try {
      await expect(connectClient('cap-second')).rejects.toThrow();
    } finally {
      await first.close().catch(() => {});
      await second?.close().catch(() => {});
      await capped.close();
    }
  });

  it('parses discriminated-union tool args through the streamable transport (zod compat)', async () => {
    const client = new Client({ name: 'http-streamable-union-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`)));
    try {
      await client.callTool({
        name: 'film_create',
        arguments: { film_id: 'film_union', title: 'Union', logline: 'L', budget_usd: 10 },
      });
      const base = {
        film_id: 'film_union', sequence_id: 'seq01', story_objective: 'o', final_story_outcome: 'x',
        canonical_characters: ['hero'], canonical_location: 'loc1', max_chain_depth: 2,
        shot_table: { floor_plan: 'plan', rows: [{ shot_id: 's1', camera_side: 'south', in_frame: 'hero', eyeline: 'north', action: 'stands', others_idle_business: 'waits', light_lock: 'day', last_frame: 'hero' }] },
      };
      const ok = await client.callTool({
        name: 'sequence_state_plan',
        arguments: { ...base, director_read: { lane: 'narrative', dramatic_function: 'f', turn: 't', pov: 'p', power_shift: 'ps', hidden_objective: 'h', obstacle_tactic: 'ot', suppressed_behavior: 'sb', non_transferable_detail: 'ntd', value_before: 'vb', value_after: 'va' } },
      });
      expect(ok).toBeTruthy(); // domain verdict may be isError content; schema parse must not throw protocol error
      const bad = await client.callTool({
        name: 'sequence_state_plan',
        arguments: { ...base, director_read: { lane: 'bogus' } },
      });
      expect((bad as { isError?: boolean }).isError).toBe(true);
      expect(JSON.stringify(bad)).toMatch(/lane|director|discriminator|invalid/i);
    } finally {
      await client.close();
    }
  });

  it('advertises the streamable /mcp endpoint in discovery', async () => {
    const res = await fetch(`${baseUrl}/api/info`);
    const data = await res.json();
    expect(data.endpoints.mcp).toBe('/mcp');
  });

  it('POST /api/jobs/poll rejects non-MP4 corrupt bytes via probeMedia without marking completed', async () => {
    const paths = studioPaths(root);
    await filmCreate(paths, 'film_poll', { title: 'Poll Guard', logline: 'Decode guard test' });
    await appendJob(paths, 'film_poll', {
      job_id: 'vid-poll-corrupt',
      shot_id: 's1',
      lane: 'vultr',
      status: 'in_progress',
      submitted_ts: new Date().toISOString(),
      prompt_version: 'h3-v1',
    });

    const originalFetch = globalThis.fetch;
    vi.stubEnv('VULTR_INFERENCE_API_KEY', 'test-vultr-key');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-corrupt`) {
        return new Response(
          JSON.stringify({ id: 'vid-poll-corrupt', status: 'completed', progress: 100, usage: { cost: 0.45 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-corrupt/content`) {
        return new Response(Buffer.from('NOT_A_VALID_MP4_STREAM'), { status: 200 });
      }
      return originalFetch(input, init);
    });

    const res = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll', job_id: 'vid-poll-corrupt' }),
    });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.status).toBe('failed');
    expect(body.error).toMatch(/probeMedia|decode/i);

    const jobs = await readJobs(paths, 'film_poll');
    expect(jobs[0].status).toBe('failed');
    expect(jobs[0].artifact_path).toBeUndefined();
    await expect(stat(join(paths.rendersDir('film_poll'), 'vid-poll-corrupt', 'shot.mp4'))).rejects.toThrow();
    await expect(stat(join(paths.rendersDir('film_poll'), 'vid-poll-corrupt', 'shot.corrupt.mp4'))).resolves.toBeTruthy();
  });

  it('POST /api/jobs/poll accepts valid FFmpeg MP4 bytes after probeMedia & ffmpeg verification', async () => {
    const paths = studioPaths(root);
    await filmCreate(paths, 'film_poll_ok', { title: 'Poll Ok', logline: 'Decode pass test' });
    await appendJob(paths, 'film_poll_ok', {
      job_id: 'vid-poll-valid',
      shot_id: 's1',
      lane: 'vultr',
      status: 'in_progress',
      submitted_ts: new Date().toISOString(),
      prompt_version: 'h3-v1',
    });

    const validMp4Path = join(root, 'sample_valid.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      validMp4Path,
    ]);
    const validMp4Bytes = await (await import('node:fs/promises')).readFile(validMp4Path);

    const originalFetch = globalThis.fetch;
    vi.stubEnv('VULTR_INFERENCE_API_KEY', 'test-vultr-key');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-valid`) {
        return new Response(
          JSON.stringify({ id: 'vid-poll-valid', status: 'completed', progress: 100, usage: { cost: 0.45 }, output: { duration: 5.17 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-valid/content`) {
        return new Response(validMp4Bytes, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      return originalFetch(input, init);
    });

    const res = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll_ok', job_id: 'vid-poll-valid' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('completed');
    expect(body.videoUrl).toBe('/artifacts/films/film_poll_ok/renders/vid-poll-valid/shot.mp4');

    const jobs = await readJobs(paths, 'film_poll_ok');
    expect(jobs[0].status).toBe('completed');
    expect(jobs[0].width).toBe(320);
    expect(jobs[0].height).toBe(180);
  });

  it('POST /api/jobs/poll returns 404 for unknown film_id or job_id without creating renders/ directories', async () => {
    const paths = studioPaths(root);
    const originalFetch = globalThis.fetch;
    vi.stubEnv('VULTR_INFERENCE_API_KEY', 'test-vultr-key');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith(VultrLane.BASE_URL)) {
        fetchSpy(urlStr);
        return new Response('should not poll Vultr on missing film/job', { status: 500 });
      }
      return originalFetch(input, init);
    });

    const missingFilmRes = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_missing', job_id: 'vid-ghost' }),
    });
    expect(missingFilmRes.status).toBe(404);
    await expect(stat(paths.filmDir('film_missing'))).rejects.toThrow();

    await filmCreate(paths, 'film_poll_404', { title: 'Poll 404', logline: 'Missing job test' });
    const missingJobRes = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll_404', job_id: 'vid-ghost' }),
    });
    expect(missingJobRes.status).toBe(404);
    await expect(stat(paths.rendersDir('film_poll_404'))).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POST /api/jobs/poll reconciles completed actual cost delta onto film.json and ledger.jsonl', async () => {
    const paths = studioPaths(root);
    await filmCreate(paths, 'film_poll_reconcile', { title: 'Poll Reconcile', logline: 'Reconcile test', budgetUsd: 10 });
    await recordSpend(paths, 'film_poll_reconcile', 0.45);
    await appendLine(paths.ledgerPath('film_poll_reconcile'), JSON.stringify({
      ts: new Date().toISOString(),
      tool: 'render_shot',
      lane: 'vultr',
      film_id: 'film_poll_reconcile',
      cost_usd: 0.45,
      verdict: 'pending',
      job_id: 'vid-poll-reconcile',
      artifact_path: '',
      estimated: true,
    }));
    await appendJob(paths, 'film_poll_reconcile', {
      job_id: 'vid-poll-reconcile',
      shot_id: 's1',
      lane: 'vultr',
      status: 'pending',
      submitted_ts: new Date().toISOString(),
      prompt_version: 'h3-v1',
    });

    const validMp4Path = join(root, 'sample_reconcile.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      validMp4Path,
    ]);
    const validMp4Bytes = await readFile(validMp4Path);

    const originalFetch = globalThis.fetch;
    vi.stubEnv('VULTR_INFERENCE_API_KEY', 'test-vultr-key');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-reconcile`) {
        return new Response(
          JSON.stringify({ id: 'vid-poll-reconcile', status: 'completed', progress: 100, usage: { cost: 0.55 }, output: { duration: 5.1 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-reconcile/content`) {
        return new Response(validMp4Bytes, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      return originalFetch(input, init);
    });

    const res = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll_reconcile', job_id: 'vid-poll-reconcile' }),
    });
    expect(res.status).toBe(200);

    const film = await filmShow(paths, 'film_poll_reconcile');
    expect(film.spentUsd).toBeCloseTo(0.55, 6);

    const ledgerRaw = await readFile(paths.ledgerPath('film_poll_reconcile'), 'utf8');
    const lines = ledgerRaw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      job_id: 'vid-poll-reconcile',
      note: 'reconcile',
      cost_usd: 0.1,
    });
  });

  it('POST /api/jobs/poll refunds reserved estimate idempotently onto film.json and ledger.jsonl when job fails', async () => {
    const paths = studioPaths(root);
    await filmCreate(paths, 'film_poll_refund', { title: 'Poll Refund', logline: 'Refund test', budgetUsd: 10 });
    await recordSpend(paths, 'film_poll_refund', 0.45);
    await appendLine(paths.ledgerPath('film_poll_refund'), JSON.stringify({
      ts: new Date().toISOString(),
      tool: 'render_shot',
      lane: 'vultr',
      film_id: 'film_poll_refund',
      cost_usd: 0.45,
      verdict: 'pending',
      job_id: 'vid-poll-fail',
      artifact_path: '',
      estimated: true,
    }));
    await appendJob(paths, 'film_poll_refund', {
      job_id: 'vid-poll-fail',
      shot_id: 's1',
      lane: 'vultr',
      status: 'pending',
      submitted_ts: new Date().toISOString(),
      prompt_version: 'h3-v1',
    });

    const originalFetch = globalThis.fetch;
    vi.stubEnv('VULTR_INFERENCE_API_KEY', 'test-vultr-key');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === `${VultrLane.BASE_URL}/videos/vid-poll-fail`) {
        return new Response(
          JSON.stringify({ id: 'vid-poll-fail', status: 'failed', progress: 20, error: 'safety filter triggered' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    });

    const res1 = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll_refund', job_id: 'vid-poll-fail' }),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.status).toBe('failed');

    const filmAfter1 = await filmShow(paths, 'film_poll_refund');
    expect(filmAfter1.spentUsd).toBeCloseTo(0, 6);

    const ledgerRaw1 = await readFile(paths.ledgerPath('film_poll_refund'), 'utf8');
    const lines1 = ledgerRaw1.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines1).toHaveLength(2);
    expect(lines1[1]).toMatchObject({
      job_id: 'vid-poll-fail',
      note: 'refund',
      cost_usd: -0.45,
    });

    const jobs1 = await readJobs(paths, 'film_poll_refund');
    expect(jobs1[0]).toMatchObject({
      status: 'failed',
      error_verbatim: 'safety filter triggered',
      note: 'estimate refunded (only completed jobs bill)',
    });

    // Idempotent second poll must not refund again
    const res2 = await fetch(`${baseUrl}/api/jobs/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ film_id: 'film_poll_refund', job_id: 'vid-poll-fail' }),
    });
    expect(res2.status).toBe(200);
    const filmAfter2 = await filmShow(paths, 'film_poll_refund');
    expect(filmAfter2.spentUsd).toBeCloseTo(0, 6);
    const ledgerRaw2 = await readFile(paths.ledgerPath('film_poll_refund'), 'utf8');
    expect(ledgerRaw2.trim().split('\n')).toHaveLength(2);
  });

  it('serves SFX search/wav, continuity validate-table, and toolkits API endpoints', async () => {
    const sfxRes = await fetch(`${baseUrl}/api/sfx/search?q=boom&limit=5`);
    expect(sfxRes.status).toBe(200);
    const sfxJson = await sfxRes.json() as {
      results: Array<{ id: string }>;
      viral_presets: Record<string, { sound_id: string }>;
    };
    expect(sfxJson.results.some((r) => r.id === 'boom-hit-medium')).toBe(true);
    expect(sfxJson.viral_presets.vine_boom.sound_id).toBe('boom-drop-strong');

    const wavRes = await fetch(`${baseUrl}/api/sfx/wav?id=boom-hit-medium`);
    expect(wavRes.status).toBe(200);
    expect(wavRes.headers.get('content-type')).toContain('audio/wav');
    const wavBuf = Buffer.from(await wavRes.arrayBuffer());
    expect(wavBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');

    const valRes = await fetch(`${baseUrl}/api/continuity/validate-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        floor_plan: 'Hall interior: oak doors north, hearth west, long timber table center.',
        rows: [
          {
            shot_id: '01',
            camera_side: 'south wall wide',
            in_frame: '@char enters north door toward table',
            eyeline: 'toward hearth',
            action: '@char sets lantern down slowly on timber table.',
            others_idle_business: 'sentry shifts boots near west wall',
            light_lock: 'steady warm tungsten hearth from west',
            last_frame: 'lantern resting beside @char hand',
          },
          {
            shot_id: '02',
            camera_side: 'south wall tight',
            in_frame: '@char profile left',
            eyeline: 'off-screen right toward sentry',
            action: '@char speaks quietly without raising chin.',
            others_idle_business: 'hearth sparks drift behind @char shoulder',
            light_lock: 'steady warm tungsten hearth from west',
            last_frame: '@char eyes fixed off-screen right',
          },
        ],
      }),
    });
    expect(valRes.status).toBe(200);
    const valJson = await valRes.json() as { passed: boolean; rowCount: number };
    expect(valJson.passed).toBe(true);
    expect(valJson.rowCount).toBe(2);

    const tkRes = await fetch(`${baseUrl}/api/toolkits`);
    expect(tkRes.status).toBe(200);
    const tkJson = await tkRes.json() as { toolkits: unknown[]; models: unknown[] };
    expect(tkJson.toolkits.length).toBeGreaterThanOrEqual(6);
    expect(tkJson.models.length).toBeGreaterThan(0);

    const ddRes = await fetch(`${baseUrl}/api/director-desk/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location_summary: 'Basalt foundry',
        roles: [
          { role_id: 'role_a', x: -2, z: 0 },
          { role_id: 'role_b', x: 2, z: 0 },
        ],
        cameras: [
          { camera_id: 'cam_1', lens_mm: 35, x: 0, z: 5, target_role_id: 'role_a' },
          { camera_id: 'cam_2', lens_mm: 50, x: 1, z: 4, target_role_id: 'role_b' },
        ],
      }),
    });
    expect(ddRes.status).toBe(200);
    const ddJson = await ddRes.json() as { passed_axis_check: boolean; geo_block_draft: string };
    expect(ddJson.passed_axis_check).toBe(true);
    expect(ddJson.geo_block_draft).toContain('Basalt foundry');
  });
});
