// test/delivery/track.test.ts — delivery sidecar path safety + download stamping.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordDownload, redirectTarget, resolveDeliverySidecar } from '../../src/delivery/track.js';

describe('delivery track helpers', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-track-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('resolveDeliverySidecar accepts plain single segments and rejects traversal/hidden names', () => {
    const p = resolveDeliverySidecar(root, 'film_1', 'clip.mp4');
    expect(p).toBe(join(root, 'films', 'film_1', 'renders', 'deliver', 'clip.mp4.url.json'));
    expect(resolveDeliverySidecar(root, '..', 'clip.mp4')).toBeNull();
    expect(resolveDeliverySidecar(root, 'a/b', 'clip.mp4')).toBeNull();
    expect(resolveDeliverySidecar(root, 'film_1', '../clip.mp4')).toBeNull();
    expect(resolveDeliverySidecar(root, 'film_1', '.hidden')).toBeNull();
    expect(resolveDeliverySidecar(root, 'film_1', 'a\\b')).toBeNull();
    expect(resolveDeliverySidecar(root, '', 'clip.mp4')).toBeNull();
  });

  it('recordDownload stamps downloaded_at once and is idempotent on later calls', async () => {
    const dir = join(root, 'films', 'f1', 'renders', 'deliver');
    await mkdir(dir, { recursive: true });
    const sidecarPath = join(dir, 'clip.mp4.url.json');
    await writeFile(sidecarPath, JSON.stringify({
      url: 'https://cdn/clip.mp4',
      signed_url: 'https://signed/clip.mp4',
      downloaded_at: null,
    }), 'utf8');

    const first = await recordDownload(sidecarPath, () => new Date('2026-12-22T10:00:00Z'));
    expect(first?.downloaded_at).toBe('2026-12-22T10:00:00.000Z');
    const stored = JSON.parse(await readFile(sidecarPath, 'utf8'));
    expect(stored.downloaded_at).toBe('2026-12-22T10:00:00.000Z');

    const second = await recordDownload(sidecarPath, () => new Date('2026-12-22T11:00:00Z'));
    expect(second?.downloaded_at).toBe('2026-12-22T10:00:00.000Z');
    expect(JSON.parse(await readFile(sidecarPath, 'utf8')).downloaded_at).toBe('2026-12-22T10:00:00.000Z');
  });

  it('recordDownload returns null for missing or malformed sidecars', async () => {
    expect(await recordDownload(join(root, 'missing.url.json'))).toBeNull();
    const bad = join(root, 'bad.url.json');
    await writeFile(bad, '{oops', 'utf8');
    expect(await recordDownload(bad)).toBeNull();
    const noUrl = join(root, 'nourl.url.json');
    await writeFile(noUrl, JSON.stringify({ signed_url: 'https://x' }), 'utf8');
    expect(await recordDownload(noUrl)).toBeNull();
  });

  it('redirectTarget prefers signed_url and falls back to url', () => {
    expect(redirectTarget({ url: 'https://cdn/a', signed_url: 'https://signed/a' })).toBe('https://signed/a');
    expect(redirectTarget({ url: 'https://cdn/a', signed_url: null })).toBe('https://cdn/a');
    expect(redirectTarget({ url: 'https://cdn/a' })).toBe('https://cdn/a');
  });
});
