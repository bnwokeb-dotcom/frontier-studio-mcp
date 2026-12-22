// test/delivery/purge_sweeper.test.ts — sweeper removes expired link-lane deliveries.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { purgeExpired } from '../../scripts/lib/purge_sweeper.mjs';

describe('purgeExpired', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-purge-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function writeSidecar(rel: string, sidecar: Record<string, unknown>, purgeText = 'https://cdn/x\n') {
    const full = join(root, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, JSON.stringify(sidecar), 'utf8');
    await writeFile(full.replace(/\.url\.json$/, '.purge'), purgeText, 'utf8');
    return full;
  }

  const exists = async (p: string) => {
    try { await stat(p); return true; } catch { return false; }
  };

  it('deletes expired purge_at sidecars + .purge markers and calls deleteObject', async () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const sidecarPath = await writeSidecar('films/f1/renders/deliver/a.mp4.url.json', {
      url: 'https://cdn/a.mp4',
      purge_at: '2026-12-22T11:00:00Z',
      downloaded_at: null,
    });
    const calls: unknown[] = [];
    const report = await purgeExpired({
      root,
      now: () => now,
      deleteObject: async (s: unknown) => { calls.push(s); },
    });
    expect(report.scanned).toBe(1);
    expect(report.deleted).toEqual([{ sidecar: sidecarPath, url: 'https://cdn/a.mp4', reason: 'purge_at' }]);
    expect(calls).toHaveLength(1);
    expect(await exists(sidecarPath)).toBe(false);
    expect(await exists(sidecarPath.replace(/\.url\.json$/, '.purge'))).toBe(false);
  });

  it('deletes after download TTL (downloaded_at + purge_after_hours)', async () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const sidecarPath = await writeSidecar('films/f1/renders/deliver/b.mp4.url.json', {
      url: 'https://cdn/b.mp4',
      purge_at: '2026-12-30T00:00:00Z',
      downloaded_at: '2026-12-21T11:00:00Z',
      purge_after_hours: 24,
    });
    const report = await purgeExpired({
      root,
      now: () => now,
      deleteObject: async () => {},
    });
    expect(report.deleted).toEqual([{ sidecar: sidecarPath, url: 'https://cdn/b.mp4', reason: 'download_ttl' }]);
    expect(await exists(sidecarPath)).toBe(false);
  });

  it('leaves unexpired sidecars untouched', async () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const sidecarPath = await writeSidecar('films/f1/renders/deliver/c.mp4.url.json', {
      url: 'https://cdn/c.mp4',
      purge_at: '2026-12-23T12:00:00Z',
      downloaded_at: '2026-12-22T11:00:00Z',
      purge_after_hours: 24,
    });
    let called = 0;
    const report = await purgeExpired({
      root,
      now: () => now,
      deleteObject: async () => { called += 1; },
    });
    expect(report.scanned).toBe(1);
    expect(report.deleted).toEqual([]);
    expect(called).toBe(0);
    expect(await exists(sidecarPath)).toBe(true);
  });

  it('skips malformed sidecars and reports deleteObject errors while keeping the sidecar', async () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const bad = join(root, 'films/f1/renders/deliver/bad.mp4.url.json');
    await mkdir(join(bad, '..'), { recursive: true });
    await writeFile(bad, '{not-json', 'utf8');
    const failing = await writeSidecar('films/f1/renders/deliver/d.mp4.url.json', {
      url: 'https://cdn/d.mp4',
      purge_at: '2026-12-22T11:00:00Z',
    });
    const report = await purgeExpired({
      root,
      now: () => now,
      deleteObject: async () => { throw new Error('r2 down'); },
    });
    expect(report.scanned).toBe(2);
    expect(report.deleted).toEqual([]);
    expect(report.errors).toEqual([{ sidecar: failing, error: 'r2 down' }]);
    expect(await exists(failing)).toBe(true);
    expect(JSON.parse(await readFile(failing, 'utf8')).url).toBe('https://cdn/d.mp4');
  });
});
