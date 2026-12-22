import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile, symlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const script = resolve(process.cwd(), 'scripts/studio-backup.mjs');

async function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [script, ...args]);
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

describe('studio-backup script', () => {
  let root: string;
  let studio: string;
  let backup: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-backup-'));
    studio = join(root, 'studio');
    backup = join(root, 'backup');
    await mkdir(join(studio, 'films', 'f1', 'shots'), { recursive: true });
    await writeFile(join(studio, 'studio.json'), JSON.stringify({ activeFilmId: 'f1' }));
    await writeFile(join(studio, 'films', 'f1', 'film.json'), JSON.stringify({ title: 'T' }));
    await writeFile(join(studio, 'films', 'f1', 'shots', 's1.json'), JSON.stringify({ id: 's1' }));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('backs up a studio with a hash manifest and verifies it', async () => {
    const res = await run(['backup', studio, backup]);
    expect(res.code).toBe(0);
    const manifest = JSON.parse(await readFile(join(backup, 'manifest.json'), 'utf8'));
    expect(manifest.fileCount).toBe(3);
    expect(manifest.files.map((f: { path: string }) => f.path)).toContain('films/f1/shots/s1.json');
    expect(manifest.files.every((f: { sha256: string }) => /^[a-f0-9]{64}$/.test(f.sha256))).toBe(true);

    const verify = await run(['verify', backup]);
    expect(verify.code).toBe(0);
  });

  it('detects tampering on verify', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    await writeFile(join(backup, 'studio', 'films', 'f1', 'film.json'), '{"title":"HACKED"}');
    const verify = await run(['verify', backup]);
    expect(verify.code).not.toBe(0);
    expect(verify.stdout + verify.stderr).toMatch(/mismatch/i);
  });

  it('restores into an empty target; an identical target needs no --force', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    const restored = join(root, 'restored');
    expect((await run(['restore', backup, restored])).code).toBe(0);
    expect(await readFile(join(restored, 'films', 'f1', 'shots', 's1.json'), 'utf8')).toContain('s1');

    // Identical target: nothing outside the manifest, so restore is safe without --force.
    expect((await run(['restore', backup, restored])).code).toBe(0);
    expect((await run(['restore', backup, restored, '--force'])).code).toBe(0);
  });

  it('refuses to back up into a directory inside the studio root', async () => {
    const res = await run(['backup', studio, join(studio, 'backup-inside')]);
    expect(res.code).not.toBe(0);
  });

  it('restore --force makes the target identical (extras removed) and verifies clean', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    const target = join(root, 'target');
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'extra.txt'), 'junk');
    await writeFile(join(studio, 'studio.json'), '{"activeFilmId":"f1"}'); // unchanged source is irrelevant; target gets extra only
    const res = await run(['restore', backup, target, '--force']);
    expect(res.code).toBe(0);
    await expect(readFile(join(target, 'extra.txt'), 'utf8')).rejects.toThrow();
    expect(await readFile(join(target, 'studio.json'), 'utf8')).toContain('f1');
  });

  it('refuses restore into a target with extras before mutating anything', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    const target = join(root, 'target2');
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'extra.txt'), 'junk');
    await writeFile(join(target, 'studio.json'), 'ORIGINAL');
    const res = await run(['restore', backup, target]);
    expect(res.code).not.toBe(0);
    expect(await readFile(join(target, 'studio.json'), 'utf8')).toBe('ORIGINAL');
  });

  it('leaves no husk after a failed backup and allows retry', async () => {
    const fileRoot = join(root, 'a-file');
    await writeFile(fileRoot, 'x');
    const bad = await run(['backup', fileRoot, backup]);
    expect(bad.code).not.toBe(0);
    await expect(stat(backup)).rejects.toThrow();
    expect((await run(['backup', studio, backup])).code).toBe(0);
  });

  it('reports a malformed manifest cleanly (one-line error, no stack)', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    await writeFile(join(backup, 'manifest.json'), '{bad json');
    const res = await run(['verify', backup]);
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/ERROR/);
    expect(res.stderr).not.toMatch(/\n\s+at /);
  });

  it('rejects a manifest with traversal paths', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    const manifest = JSON.parse(await readFile(join(backup, 'manifest.json'), 'utf8'));
    manifest.files.push({ path: '../outside.txt', bytes: 1, sha256: '0'.repeat(64) });
    await writeFile(join(backup, 'manifest.json'), JSON.stringify(manifest));
    const res = await run(['verify', backup]);
    expect(res.code).toBe(1);
  });

  it('refuses to back up a tree containing symlinks instead of silently skipping them', async () => {
    const linkPath = join(studio, 'linked.json');
    try {
      await symlink(join(studio, 'studio.json'), linkPath);
    } catch {
      return; // platform without symlink privilege: nothing to assert
    }
    const res = await run(['backup', studio, backup]);
    expect(res.code).not.toBe(0);
    expect(res.stderr + res.stdout).toMatch(/symlink/i);
  });

  it('refuses to overwrite an existing backup', async () => {
    expect((await run(['backup', studio, backup])).code).toBe(0);
    expect((await run(['backup', studio, backup])).code).not.toBe(0);
  });
});
