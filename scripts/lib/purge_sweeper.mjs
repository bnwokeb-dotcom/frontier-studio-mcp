// scripts/lib/purge_sweeper.mjs — delete expired delivered renders.
//
// Scans the studio tree for .url.json sidecars written by deliverLinkLane and,
// for each one whose purge_at (or download ttl) has passed, deletes the R2
// object (via an injected deleter) and removes the sidecar + .purge marker
// from disk. Safe to unit test with stubs: no env reads, no network calls
// except the injected deleter, and only touches files this lane created.
//
// Usage:
//   import { purgeExpired } from './scripts/lib/purge_sweeper.mjs';
//   const report = await purgeExpired({
//     root: STUDIO_ROOT,
//     now: () => Date.now(),
//     deleteObject: async (sidecar) => { ... },
//   });

import { stat, readFile, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const SIDECAR_SUFFIX = '.url.json';
const PURGE_SUFFIX = '.purge';

async function findSidecars(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = await stat(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...(await findSidecars(full)));
    } else if (entry.endsWith(SIDECAR_SUFFIX)) {
      out.push(full);
    }
  }
  return out;
}

export async function purgeExpired({ root, now, deleteObject }) {
  const report = { scanned: 0, deleted: [], errors: [] };
  const nowMs = now();

  const sidecars = await findSidecars(root);
  for (const sidecarPath of sidecars) {
    report.scanned += 1;
    let sidecar;
    try {
      sidecar = JSON.parse(await readFile(sidecarPath, 'utf8'));
    } catch {
      continue; // not ours, or unreadable — skip
    }
    if (!sidecar || typeof sidecar !== 'object' || !sidecar.url) {
      continue;
    }

    const purgeAt = sidecar.purge_at ? new Date(sidecar.purge_at).getTime() : 0;
    const downloadedAt = sidecar.downloaded_at
      ? new Date(sidecar.downloaded_at).getTime()
      : 0;
    const purgeAfterHours = sidecar.purge_after_hours ?? sidecar.ttl_hours ?? 24;
    const downloadTtlMs = purgeAfterHours * 3600 * 1000;

    let reason = null;
    if (downloadedAt && nowMs - downloadedAt >= downloadTtlMs) {
      reason = 'download_ttl';
    } else if (purgeAt && nowMs >= purgeAt) {
      reason = 'purge_at';
    }

    if (!reason) continue;

    try {
      await deleteObject(sidecar);
    } catch (e) {
      report.errors.push({
        sidecar: sidecarPath,
        error: e?.message ?? String(e),
      });
      continue;
    }

    const dir = sidecarPath.slice(0, -SIDECAR_SUFFIX.length);
    const purgePath = dir + PURGE_SUFFIX;
    try { await unlink(sidecarPath); } catch {}
    try { await unlink(purgePath); } catch {}

    report.deleted.push({ sidecar: sidecarPath, url: sidecar.url, reason });
  }

  return report;
}
