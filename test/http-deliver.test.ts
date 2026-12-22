// test/http-deliver.test.ts — GET /api/deliver/<filmId>/<filename> redirect + download stamp.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHttpServer, type StudioHttpServer } from '../src/http.js';

describe('GET /api/deliver', () => {
  let root: string;
  let server: StudioHttpServer;
  let baseUrl: string;
  let sidecarPath: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-deliver-http-'));
    vi.stubEnv('MCP_HTTP_TOKEN', 'test-token-1234567890');
    server = await startHttpServer({ studioRoot: root, port: 0, host: '127.0.0.1' });
    const addr = server.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3000;
    baseUrl = `http://127.0.0.1:${port}`;

    const dir = join(root, 'films', 'film1', 'renders', 'deliver');
    await mkdir(dir, { recursive: true });
    sidecarPath = join(dir, 'clip.mp4.url.json');
    await writeFile(sidecarPath, JSON.stringify({
      url: 'https://cdn.example.com/clip.mp4',
      signed_url: 'https://signed.example.com/clip.mp4?sig=abc',
      downloaded_at: null,
      purge_at: '2026-12-23T12:00:00Z',
    }), 'utf8');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });

  it('is token-exempt, redirects 302 to signed_url, and stamps downloaded_at', async () => {
    const res = await fetch(`${baseUrl}/api/deliver/film1/clip.mp4`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://signed.example.com/clip.mp4?sig=abc');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const stored = JSON.parse(await readFile(sidecarPath, 'utf8'));
    expect(typeof stored.downloaded_at).toBe('string');
    expect(Number.isNaN(Date.parse(stored.downloaded_at))).toBe(false);
  });

  it('falls back to url when signed_url is absent', async () => {
    await writeFile(sidecarPath, JSON.stringify({
      url: 'https://cdn.example.com/clip.mp4',
      downloaded_at: null,
    }), 'utf8');
    const res = await fetch(`${baseUrl}/api/deliver/film1/clip.mp4`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://cdn.example.com/clip.mp4');
  });

  it('returns 404 for a missing sidecar and 400 for malformed paths', async () => {
    expect((await fetch(`${baseUrl}/api/deliver/film1/missing.mp4`, { redirect: 'manual' })).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/deliver/onlyone`, { redirect: 'manual' })).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/deliver/film1/.hidden`, { redirect: 'manual' })).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/deliver/film1/a%2Fb`, { redirect: 'manual' })).status).toBe(400);
  });
});
