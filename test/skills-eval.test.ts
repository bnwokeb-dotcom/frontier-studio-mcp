import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const grader = resolve(process.cwd(), 'scripts/skills-eval.mjs');
const evalsRoot = resolve(process.cwd(), 'skills/evals');
const EXPECTED_SKILLS = [
  'mythic-story-architect',
  'creature-character-designer',
  'subtext-screenplay-writer',
  'mythic-cinematographer-dp',
  'soundstage-post-supervisor',
  'youtube-packaging-director',
  'frontier-mcp-producer',
];

async function runGrader(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [grader, ...args]);
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

describe('skills eval definitions', () => {
  it('ships valid deterministic evals for all seven production skills', async () => {
    const dirs = (await readdir(evalsRoot, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(dirs).toEqual([...EXPECTED_SKILLS].sort());
    for (const skill of EXPECTED_SKILLS) {
      const parsed = JSON.parse(await readFile(join(evalsRoot, skill, 'evals.json'), 'utf8'));
      expect(parsed.skill_name).toBe(skill);
      expect(parsed.evals.length).toBeGreaterThanOrEqual(2);
      const ids = parsed.evals.map((e: { id: number }) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const evalCase of parsed.evals) {
        expect(evalCase.prompt.length).toBeGreaterThan(40);
        expect(evalCase.checks.length).toBeGreaterThanOrEqual(3);
        for (const check of evalCase.checks) {
          expect(check.name).toBeTruthy();
          expect(['contains', 'not_contains', 'regex']).toContain(check.type);
          expect(typeof check.pattern).toBe('string');
          expect(check.pattern.length).toBeGreaterThan(0);
          if (check.type === 'regex') expect(() => new RegExp(check.pattern, 'i')).not.toThrow();
        }
      }
    }
  });
});

describe('skills-eval grader', () => {
  let root: string;
  let outputs: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-skills-eval-'));
    outputs = join(root, 'outputs');
    await mkdir(join(outputs, 'mythic-story-architect'), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('grades with-skill pass and without-skill fail, reporting missing outputs honestly', async () => {
    const passing = [
      '0:00 — the condemned oath-breaker kneels before the Order of the Seventh Seal.',
      '0–3s irreversible ritual image: the relic seal cracks.',
      'Beat 2 (3–8s): iron tools; the curse marks his bloodline.',
      'The irreversible price: his name is struck from the Order rolls forever.',
    ].join('\n');
    await writeFile(join(outputs, 'mythic-story-architect', '1.md'), passing);
    await writeFile(
      join(outputs, 'mythic-story-architect', '1.without.md'),
      'For centuries, a cute dragon lived under the floorboards. Once upon a time a clerk used a loophole and everyone was happy.',
    );

    const res = await runGrader([outputs]);
    expect(res.code).toBe(0);
    const report = JSON.parse(res.stdout);
    const withEntry = report.results.find((r: { skill: string; id: number; variant: string }) => r.skill === 'mythic-story-architect' && r.id === 1 && r.variant === 'with');
    const withoutEntry = report.results.find((r: { skill: string; id: number; variant: string }) => r.skill === 'mythic-story-architect' && r.id === 1 && r.variant === 'without');
    expect(withEntry.present).toBe(true);
    expect(withEntry.passed).toBe(withEntry.total);
    expect(withoutEntry.present).toBe(true);
    expect(withoutEntry.passed).toBeLessThan(withoutEntry.total);
    const missing = report.results.find((r: { skill: string }) => r.skill === 'soundstage-post-supervisor');
    expect(missing.present).toBe(false);
    expect(report.summary.with.present).toBeGreaterThan(0);
  });

  it('exits non-zero when the with-skill pass rate is below the floor', async () => {
    const res = await runGrader([outputs, '--min-pass-rate', '0.5']);
    expect(res.code).toBe(1);
  });

  it('counts missing outputs in the pass-rate denominator (omission cannot game the floor)', async () => {
    // One fully-passing case present; the other 9 defined outputs missing.
    await writeFile(join(outputs, 'mythic-story-architect', '1.md'), [
      '0:00 — the oath-breaker kneels before the Order.',
      'irreversible: his name is struck from the rolls. Crown, relic, oath.',
    ].join('\n'));
    const res = await runGrader([outputs, '--min-pass-rate', '0.8']);
    expect(res.code).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.summary.with.passRate).toBeLessThan(0.8);
  });

  it('exits 2 when the outputs path is a file, not a directory', async () => {
    const filePath = join(root, 'a-file');
    await writeFile(filePath, 'x');
    expect((await runGrader([filePath])).code).toBe(2);
  });

  it('exits 2 on a missing outputs directory', async () => {
    const res = await runGrader([join(root, 'does-not-exist')]);
    expect(res.code).toBe(2);
  });
});
