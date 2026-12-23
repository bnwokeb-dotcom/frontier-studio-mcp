// src/store/fs.ts
import { mkdir, rename, writeFile, readFile, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { errNotFound } from '../errors.js';

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await ensureDir(dirname(path));
  const tmp = `${path}.tmp-${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  // Windows rename-over-existing can fail transiently with EPERM/EBUSY when
  // another writer or reader holds the target open. Retry briefly before
  // surfacing the error.
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rename(tmp, path);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw e;
      lastErr = e;
      await new Promise((r) => setTimeout(r, 10 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function readJson<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw errNotFound(`no file at ${path}`, 'create it first with the tool that owns it');
    }
    throw e;
  }
}

export async function writeText(path: string, text: string): Promise<void> {
  await ensureDir(dirname(path));
  await writeFile(path, text, 'utf8');
}

export async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw errNotFound(`no file at ${path}`, 'create it first with the tool that owns it');
    }
    throw e;
  }
}

export async function appendLine(path: string, line: string): Promise<void> {
  await ensureDir(dirname(path));
  await appendFile(path, line.endsWith('\n') ? line : `${line}\n`, 'utf8');
}

/** JSON with sorted keys at every level (stable identity for config objects). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Per-key serialization of read-modify-write store operations (voice bible,
// lighting bible): same key waits, different keys run in parallel.
const keyChains = new Map<string, Promise<unknown>>();
export function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyChains.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  keyChains.set(key, tail);
  void tail.finally(() => {
    if (keyChains.get(key) === tail) keyChains.delete(key);
  });
  return run;
}
