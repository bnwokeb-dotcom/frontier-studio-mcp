// src/store/artifacts.ts — the artifact registry.
//
// Every produced file that matters (take, image, stem, transcript) gets one
// canonical record: asset_id, uri, sha256, duration_ms and metadata_uri, stored
// under films/<filmId>/artifacts/. Content-addressed by default, so the same
// bytes never produce two ids; a caller may pin a logical id (e.g. a job id).
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, writeJsonAtomic } from './fs.js';
import { errNotFound } from '../errors.js';
import type { StudioPaths } from './paths.js';
import { probeMedia } from '../qa/critic.js';

export interface ArtifactRecord {
  asset_id: string;
  kind: string;
  uri: string;
  sha256: string;
  bytes: number;
  duration_ms: number | null;
  metadata_uri: string;
  created_at: string;
}

const MEDIA_KINDS = new Set(['video', 'audio']);

function safeId(id: string): string {
  return id.replace(/[^\w.-]+/g, '_').slice(0, 96);
}

export function artifactsDir(paths: StudioPaths, filmId: string): string {
  return join(paths.filmDir(filmId), 'artifacts');
}

/** Registers a file and returns its canonical record (idempotent by content/id). */
export async function registerArtifact(
  paths: StudioPaths,
  filmId: string,
  filePath: string,
  opts: { kind: string; assetId?: string; metadata?: Record<string, unknown> },
): Promise<ArtifactRecord> {
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    throw errNotFound(
      `artifact file not found: ${filePath}`,
      'register only files that exist on disk (render/download first)',
    );
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const assetId = safeId(opts.assetId ?? `${opts.kind}_${sha256.slice(0, 16)}`);
  const dir = artifactsDir(paths, filmId);
  const recordPath = join(dir, `${assetId}.json`);
  const metadataPath = join(dir, `${assetId}.meta.json`);

  const priorMeta = await readJson<Record<string, unknown>>(metadataPath).catch(() => ({}));
  const metadata = { ...priorMeta, ...(opts.metadata ?? {}) };
  await writeJsonAtomic(metadataPath, metadata);

  let durationMs: number | null = null;
  if (MEDIA_KINDS.has(opts.kind)) {
    const probe = await probeMedia(filePath);
    durationMs = probe.exists && probe.durationS > 0 ? Math.round(probe.durationS * 1000) : null;
  }

  const prior = await readJson<ArtifactRecord>(recordPath).catch(() => null);
  const record: ArtifactRecord = {
    asset_id: assetId,
    kind: opts.kind,
    uri: pathToFileURL(filePath).href,
    sha256,
    bytes: bytes.length,
    duration_ms: durationMs,
    metadata_uri: pathToFileURL(metadataPath).href,
    created_at: prior?.created_at ?? new Date().toISOString(),
  };
  await writeJsonAtomic(recordPath, record);
  return record;
}

/** All registered artifacts of a film, oldest first. */
export async function listArtifacts(paths: StudioPaths, filmId: string): Promise<ArtifactRecord[]> {
  const dir = artifactsDir(paths, filmId);
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const records: ArtifactRecord[] = [];
  for (const name of names.filter((n) => n.endsWith('.json') && !n.endsWith('.meta.json'))) {
    const rec = await readJson<ArtifactRecord>(join(dir, name)).catch(() => null);
    if (rec) records.push(rec);
  }
  return records.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.asset_id.localeCompare(b.asset_id));
}

/** One artifact by id. */
export async function findArtifact(
  paths: StudioPaths,
  filmId: string,
  assetId: string,
): Promise<ArtifactRecord | null> {
  return readJson<ArtifactRecord>(join(artifactsDir(paths, filmId), `${safeId(assetId)}.json`)).catch(() => null);
}

/** The metadata sidecar of an artifact. */
export async function artifactMetadata(
  paths: StudioPaths,
  filmId: string,
  assetId: string,
): Promise<Record<string, unknown> | null> {
  return readJson<Record<string, unknown>>(
    join(artifactsDir(paths, filmId), `${safeId(assetId)}.meta.json`),
  ).catch(() => null);
}
