// src/delivery/track.ts — download tracking for link-lane deliveries.
//
// The redirect endpoint stamps `downloaded_at` on the sidecar the first time a
// delivery link is opened, so the sweeper can delete the object 24h after the
// download instead of 24h after publish.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DeliverySidecar {
  film_id?: string;
  channel_id?: string;
  render_path?: string;
  url: string;
  r2_key?: string | null;
  signed_url?: string | null;
  signed_expires_at?: string | null;
  downloaded_at?: string | null;
  expires_at?: string;
  purge_at?: string;
  ttl_hours?: number;
  purge_after_hours?: number;
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Resolves the sidecar path for GET /api/deliver/<filmId>/<filename>.
 * Returns null for anything that is not a plain, single path segment pair —
 * no traversal, no separators, no hidden files.
 */
export function resolveDeliverySidecar(
  studioRoot: string,
  filmId: string,
  filename: string,
): string | null {
  if (!SAFE_SEGMENT.test(filmId) || filmId === '.' || filmId === '..') return null;
  if (!SAFE_SEGMENT.test(filename) || filename === '.' || filename === '..') return null;
  if (filename.startsWith('.')) return null;
  return join(studioRoot, 'films', filmId, 'renders', 'deliver', `${filename}.url.json`);
}

/**
 * Reads a sidecar and stamps `downloaded_at` if it is not already set.
 * Returns the sidecar (with the stamped field) or null when the file is
 * missing or malformed.
 */
export async function recordDownload(
  sidecarPath: string,
  now: () => Date = () => new Date(),
): Promise<DeliverySidecar | null> {
  let sidecar: DeliverySidecar;
  try {
    sidecar = JSON.parse(await readFile(sidecarPath, 'utf8')) as DeliverySidecar;
  } catch {
    return null;
  }
  if (!sidecar || typeof sidecar !== 'object' || typeof sidecar.url !== 'string' || !sidecar.url) {
    return null;
  }

  if (!sidecar.downloaded_at) {
    sidecar.downloaded_at = now().toISOString();
    try {
      await writeFile(sidecarPath, JSON.stringify(sidecar, null, 2), 'utf8');
    } catch {
      // A read-only sidecar still redirects; the sweeper falls back to purge_at.
    }
  }
  return sidecar;
}

/** The URL the redirect should send the client to: signed URL when present. */
export function redirectTarget(sidecar: DeliverySidecar): string {
  return sidecar.signed_url || sidecar.url;
}
