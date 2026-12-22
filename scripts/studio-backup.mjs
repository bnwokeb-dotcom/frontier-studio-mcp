// scripts/studio-backup.mjs — snapshot / verify / restore a STUDIO_ROOT tree.
//
// Usage:
//   node scripts/studio-backup.mjs backup  <studioRoot> <backupDir>
//   node scripts/studio-backup.mjs verify  <backupDir>
//   node scripts/studio-backup.mjs restore <backupDir> <targetDir> [--force]
//
// A backup is <backupDir>/studio/** (plain copy) plus <backupDir>/manifest.json
// with the SHA-256 of every file (streamed, never buffered whole).
// Safety ordering: backup stages into a sibling temp dir and renames atomically
// only after the manifest is written — failures never leave a husk destination.
// Restore preflights the target BEFORE mutating: extras abort the restore, and
// --force means "make the target identical to the backup" (extras deleted,
// listed, then copied + re-verified). Symlinks anywhere in a tree abort loudly
// rather than being silently skipped or crashing the copy. Quiesce the MCP
// server before backup/restore — this copies files, it does not coordinate
// with a running writer.

import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function fail(message) {
  console.error(`[studio-backup] ERROR: ${message}`);
  process.exit(1);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Canonicalize a path, resolving symlinks in the existing prefix. */
async function canonical(path) {
  const abs = resolve(path);
  try {
    return await realpath(abs);
  } catch {
    const parent = dirname(abs);
    if (parent === abs) return abs;
    return join(await canonical(parent), basename(abs));
  }
}

async function walkEntries(rootDir) {
  const files = [];
  const symlinks = [];
  async function walk(dir) {
    const names = (await readdir(dir)).sort();
    for (const name of names) {
      const full = join(dir, name);
      const st = await lstat(full);
      const rel = relative(rootDir, full).split(sep).join('/');
      if (st.isSymbolicLink()) symlinks.push(rel);
      else if (st.isDirectory()) await walk(full);
      else if (st.isFile()) files.push({ full, rel });
    }
  }
  await walk(rootDir);
  return { files, symlinks };
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function buildManifestFiles(studioDir) {
  const { files } = await walkEntries(studioDir);
  const entries = [];
  for (const { full, rel } of files) {
    const st = await stat(full);
    entries.push({ path: rel, bytes: st.size, sha256: await sha256File(full) });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.files)) {
    fail('manifest is malformed: expected an object with a files array');
  }
  for (const entry of manifest.files) {
    const bad = (why) => fail(`manifest is malformed: ${why}`);
    if (!entry || typeof entry !== 'object') bad('file entry is not an object');
    if (typeof entry.path !== 'string' || entry.path.length === 0) bad('file entry has no path');
    const segments = entry.path.split(/[\\/]/);
    if (isAbsolute(entry.path) || /^[a-zA-Z]:/.test(entry.path) || segments.includes('..')) {
      bad(`unsafe file path in manifest: ${entry.path}`);
    }
    if (typeof entry.bytes !== 'number' || !Number.isFinite(entry.bytes) || entry.bytes < 0) {
      bad(`bad byte count for ${entry.path}`);
    }
    if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
      bad(`bad sha256 for ${entry.path}`);
    }
  }
  return manifest;
}

async function loadManifest(backupDir) {
  const manifestPath = join(resolve(backupDir), 'manifest.json');
  if (!(await exists(manifestPath))) fail(`manifest not found: ${manifestPath}`);
  let parsed;
  try {
    parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (e) {
    fail(`manifest is not valid JSON: ${e.message}`);
  }
  return validateManifest(parsed);
}

async function verifyTree(studioDir, manifest) {
  const mismatches = [];
  const seen = new Set();
  const { files, symlinks } = await walkEntries(studioDir);
  for (const rel of symlinks) mismatches.push(`symlink not backed up: ${rel}`);
  const byPath = new Map(files.map((f) => [f.rel, f.full]));
  for (const entry of manifest.files) {
    seen.add(entry.path);
    const full = byPath.get(entry.path);
    if (!full) {
      mismatches.push(`missing: ${entry.path}`);
      continue;
    }
    if ((await sha256File(full)) !== entry.sha256) mismatches.push(`hash mismatch: ${entry.path}`);
  }
  for (const { rel } of files) {
    if (!seen.has(rel)) mismatches.push(`unexpected file: ${rel}`);
  }
  return mismatches;
}

async function cmdBackup(studioRoot, backupDir) {
  const src = resolve(studioRoot);
  const dest = resolve(backupDir);
  if (!(await exists(src))) fail(`studio root not found: ${src}`);
  const srcStat = await stat(src);
  if (!srcStat.isDirectory()) fail(`studio root is not a directory: ${src}`);
  const [srcCanon, destCanon] = [await canonical(src), await canonical(dest)];
  if (destCanon === srcCanon || destCanon.startsWith(srcCanon + sep)) {
    fail('backup directory must not be inside the studio root (recursive copy)');
  }
  if (await exists(dest)) fail(`backup destination already exists: ${dest}`);

  const { symlinks } = await walkEntries(src);
  if (symlinks.length > 0) {
    fail(`symlinks are not supported in studio trees (refusing silent omission): ${symlinks.slice(0, 5).join(', ')}${symlinks.length > 5 ? ` (+${symlinks.length - 5} more)` : ''}`);
  }

  const stage = `${dest}.tmp-${randomBytes(4).toString('hex')}`;
  try {
    await mkdir(stage, { recursive: true });
    const stagedStudio = join(stage, 'studio');
    await cp(src, stagedStudio, { recursive: true });
    const files = await buildManifestFiles(stagedStudio);
    const manifest = {
      createdAt: new Date().toISOString(),
      fileCount: files.length,
      totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
      files,
    };
    await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await rename(stage, dest);
    console.log(`[studio-backup] backup complete: ${files.length} files, ${manifest.totalBytes} bytes -> ${dest}`);
  } catch (e) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    fail(`backup failed (no destination created): ${e.message}`);
  }
}

async function cmdVerify(backupDir) {
  const dest = resolve(backupDir);
  const manifest = await loadManifest(dest);
  const staged = join(dest, 'studio');
  if (!(await exists(staged))) fail(`backup payload not found: ${staged}`);
  const mismatches = await verifyTree(staged, manifest);
  if (mismatches.length > 0) {
    for (const m of mismatches) console.log(`[studio-backup] MISMATCH: ${m}`);
    fail(`verification failed with ${mismatches.length} mismatch(es)`);
  }
  console.log(`[studio-backup] verify OK: ${manifest.fileCount} files match manifest`);
}

async function cmdRestore(backupDir, targetDir, force) {
  const dest = resolve(backupDir);
  const target = resolve(targetDir);
  const manifest = await loadManifest(dest);
  const staged = join(dest, 'studio');
  if (!(await exists(staged))) fail(`backup payload not found: ${staged}`);
  const [destCanon, targetCanon] = [await canonical(dest), await canonical(target)];
  if (targetCanon === destCanon || targetCanon.startsWith(destCanon + sep)) {
    fail('restore target must not be inside the backup directory');
  }

  // Preflight BEFORE mutating: inventory the target so extras abort (or, with
  // --force, are removed as an explicitly listed part of making it identical).
  const manifestPaths = new Set(manifest.files.map((f) => f.path));
  let extras = [];
  if (await exists(target)) {
    const targetStat = await stat(target);
    if (!targetStat.isDirectory()) {
      if (!force) fail(`restore target exists and is not a directory (pass --force to replace it): ${target}`);
      await rm(target, { force: true });
    } else {
      const { files, symlinks } = await walkEntries(target);
      extras = [
        ...files.map((f) => f.full).filter((full) => !manifestPaths.has(relative(target, full).split(sep).join('/'))),
        ...symlinks.map((rel) => join(target, rel)),
      ];
      if (extras.length > 0 && !force) {
        const preview = extras.slice(0, 5).map((p) => relative(target, p)).join(', ');
        fail(`restore would leave ${extras.length} target file(s) not in the backup untouched — refusing before mutating (pass --force to make the target identical): ${preview}`);
      }
    }
  }
  for (const extra of extras) {
    console.log(`[studio-backup] removing extra target file: ${relative(target, extra)}`);
    await rm(extra, { force: true });
  }

  await mkdir(target, { recursive: true });
  await cp(staged, target, { recursive: true, force: true });
  const mismatches = await verifyTree(target, manifest);
  if (mismatches.length > 0) {
    for (const m of mismatches) console.log(`[studio-backup] MISMATCH: ${m}`);
    fail(`post-restore verification failed with ${mismatches.length} mismatch(es)`);
  }
  console.log(`[studio-backup] restore complete and verified: ${target}`);
}

const [command, ...args] = process.argv.slice(2);
const force = args.includes('--force');
const positional = args.filter((a) => a !== '--force');

try {
  if (command === 'backup' && positional.length === 2) {
    await cmdBackup(positional[0], positional[1]);
  } else if (command === 'verify' && positional.length === 1) {
    await cmdVerify(positional[0]);
  } else if (command === 'restore' && positional.length === 2) {
    await cmdRestore(positional[0], positional[1], force);
  } else {
    console.error('usage: studio-backup.mjs backup <studioRoot> <backupDir> | verify <backupDir> | restore <backupDir> <targetDir> [--force]');
    process.exit(2);
  }
} catch (e) {
  fail(`unexpected error: ${e.message}`);
}
