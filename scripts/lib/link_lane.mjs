// scripts/lib/link_lane.mjs — injectable link-lane delivery for finished renders.
//
// Pure core: no env reads, no network calls, no side effects except what the
// injected uploader and injected clock do. Safe to unit test with stubs.
//
// Usage:
//   import { deliverLinkLane } from './lib/link_lane.mjs';
//   const result = await deliverLinkLane({
//     renderPath,
//     channelId,
//     uploader: (localPath, key, contentType) => uploadToR2(...),
//     now: () => Date.now(),
//     outDir,
//     ttlHours,
//     purgeAfterHours,
//   });

import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';

/**
 * @param {string} renderPath
 * @param {string} channelId
 * @param {(localPath: string, key: string, contentType: string) => Promise<{url?: string, publicUrl?: string}>} uploader
 * @param {() => number} now
 * @param {string} [outDir]
 * @param {number} [ttlHours]
 * @param {number} [purgeAfterHours]
 */
export async function deliverLinkLane({
  renderPath,
  channelId,
  uploader,
  now,
  outDir,
  ttlHours = 24,
  purgeAfterHours = 24,
}) {
  let stats;
  try {
    stats = await stat(renderPath);
  } catch {
    throw new Error(`file not found: ${renderPath}`);
  }
  if (!stats.isFile()) throw new Error(`file not found: ${renderPath}`);

  if (typeof channelId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(channelId)) {
    throw new Error(`invalid channel id: ${channelId}`);
  }

  const filmId = `deliver-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  const key = `deliver/${channelId}/${basename(renderPath)}`;
  const contentType = renderPath.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream';

  let uploaded;
  try {
    uploaded = await uploader(renderPath, key, contentType);
  } catch (e) {
    throw new Error(`R2 upload failed: ${e?.message ?? String(e)}`);
  }

  const publicUrl = uploaded?.url ?? uploaded?.publicUrl ?? null;
  if (!publicUrl) throw new Error('R2 upload returned no public URL');

  const expiry = now() + ttlHours * 3600 * 1000;
  const purgeAt = now() + purgeAfterHours * 3600 * 1000;

  const sidecar = {
    film_id: filmId,
    channel_id: channelId,
    render_path: renderPath,
    url: publicUrl,
    r2_key: uploaded?.key ?? null,
    signed_url: uploaded?.signed_url ?? null,
    signed_expires_at: uploaded?.signed_expires_at ?? null,
    downloaded_at: null,
    expires_at: new Date(expiry).toISOString(),
    purge_at: new Date(purgeAt).toISOString(),
    ttl_hours: ttlHours,
    purge_after_hours: purgeAfterHours,
  };

  const targetDir = outDir ?? join(dirname(renderPath), 'deliver');
  await mkdir(targetDir, { recursive: true });

  const sidecarPath = join(targetDir, basename(renderPath) + '.url.json');
  const purgePath = join(targetDir, basename(renderPath) + '.purge');

  await writeFile(sidecarPath, JSON.stringify(sidecar, null, 2), 'utf8');
  await writeFile(purgePath, publicUrl + '\n', 'utf8');

  return {
    ok: true,
    lane: 'link',
    film_id: filmId,
    channel_id: channelId,
    url: publicUrl,
    expires_at: sidecar.expires_at,
    purge_at: sidecar.purge_at,
    sidecar_path: sidecarPath,
    purge_path: purgePath,
  };
}
