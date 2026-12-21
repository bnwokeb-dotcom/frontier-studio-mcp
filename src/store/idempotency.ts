// src/store/idempotency.ts — One key, one effect.
//
// A generation/enrollment tool that accepts `idempotency_key` records its
// result under a hash of (tool, key) and replays it on a retry instead of
// spending again. This is what lets Sim MCP's critic loop retry safely.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './fs.js';

export interface IdempotencyRecord<T> {
  tool: string;
  key: string;
  created_at: string;
  result: T;
}

export interface IdempotentOutcome<T> {
  result: T;
  replayed: boolean;
  recordPath: string;
}

/** Key of a (tool, key) pair on disk: stable, filesystem-safe, collision-resistant. */
export function idempotencyRecordPath(studioRoot: string, tool: string, key: string): string {
  const hash = createHash('sha256').update(`${tool}:${key.trim()}`).digest('hex').slice(0, 32);
  return join(studioRoot, '.idempotency', `${hash}.json`);
}

/**
 * Runs `fn` once per (tool, key). A second call with the same key returns the
 * recorded result with `replayed: true` and does not run `fn`.
 * No key → always runs (idempotency is opt-in per call).
 */
export async function withIdempotency<T>(
  studioRoot: string,
  tool: string,
  key: string | undefined,
  fn: () => Promise<T>,
): Promise<IdempotentOutcome<T>> {
  if (!key || key.trim().length === 0) {
    return { result: await fn(), replayed: false, recordPath: '' };
  }
  const recordPath = idempotencyRecordPath(studioRoot, tool, key);
  const prior = await readJson<IdempotencyRecord<T>>(recordPath).catch(() => null);
  if (prior) return { result: prior.result, replayed: true, recordPath };

  const result = await fn();
  await writeJsonAtomic(recordPath, {
    tool,
    key: key.trim(),
    created_at: new Date().toISOString(),
    result,
  } satisfies IdempotencyRecord<T>);
  return { result, replayed: false, recordPath };
}
