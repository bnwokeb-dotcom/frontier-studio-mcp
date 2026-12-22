import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliverLinkLane } from '../scripts/lib/link_lane.mjs';

describe('link lane with stub uploader', () => {
  let root: string;
  let rendersDir: string;
  let calls: Array<{ localPath: string; key: string; contentType: string }>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-deliver-'));
    rendersDir = join(root, 'films', 'test-film', 'renders');
    await mkdir(rendersDir, { recursive: true });
    await writeFile(join(rendersDir, 'test.mp4'), Buffer.alloc(0), 'binary');
    calls = [];
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes sidecar and purge files and returns signed URL', async () => {
    const uploader = async (_localPath: string, key: string, contentType: string) => {
      calls.push({ localPath: _localPath, key, contentType });
      return { url: 'https://cdn.example.com/deliver/test.mp4' };
    };
    const fixedNow = () => 1_700_000_000_000;

    const result = await deliverLinkLane({
      renderPath: join(rendersDir, 'test.mp4'),
      channelId: 'channel-123',
      uploader,
      now: fixedNow,
      outDir: join(root, 'output'),
      ttlHours: 6,
      purgeAfterHours: 12,
    });

    expect(result.ok).toBe(true);
    expect(result.lane).toBe('link');
    expect(result.channel_id).toBe('channel-123');
    expect(result.url).toBe('https://cdn.example.com/deliver/test.mp4');
    expect(result.expires_at).toBe(new Date(1_700_000_000_000 + 6 * 3600 * 1000).toISOString());
    expect(result.purge_at).toBe(new Date(1_700_000_000_000 + 12 * 3600 * 1000).toISOString());

    const sidecar = JSON.parse(await readFile(result.sidecar_path, 'utf8'));
    expect(sidecar.url).toBe(result.url);
    expect(sidecar.channel_id).toBe('channel-123');
    expect(sidecar.ttl_hours).toBe(6);

    const purgeText = await readFile(result.purge_path, 'utf8');
    expect(purgeText.trim()).toBe(result.url);

    expect(calls).toHaveLength(1);
    expect(calls[0].key).toBe('deliver/channel-123/test.mp4');
    expect(calls[0].contentType).toBe('video/mp4');
  });

  it('throws when the render path does not exist', async () => {
    await expect(deliverLinkLane({
      renderPath: join(root, 'missing.mp4'),
      channelId: 'channel-123',
      uploader: async () => ({ url: 'https://cdn.example.com/x.mp4' }),
      now: () => Date.now(),
    })).rejects.toThrow('file not found');
  });

  it('throws when uploader returns no URL', async () => {
    await expect(deliverLinkLane({
      renderPath: join(rendersDir, 'test.mp4'),
      channelId: 'channel-123',
      uploader: async () => ({}),
      now: () => Date.now(),
    })).rejects.toThrow('no public URL');
  });
});
