import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

const execFileAsync = promisify(execFile);
const generator = resolve(process.cwd(), 'scripts/skills-generate.mjs');

async function runGenerator(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [generator, ...args], {
      // Never let a stray real key leak into a test run: the generator must
      // refuse to call the network in --dry-run regardless of env.
      env: { ...process.env, GEMINI_API_KEY: '', GOOGLE_APPLICATION_CREDENTIALS: '' },
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

describe('skills-generate dry run', () => {
  let root: string;
  let evalsRoot: string;
  let skillsRoot: string;
  let outputs: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-skills-gen-'));
    evalsRoot = join(root, 'evals');
    skillsRoot = join(root, 'skills');
    outputs = join(root, 'outputs');
    await mkdir(join(evalsRoot, 'alpha-skill'), { recursive: true });
    await mkdir(join(skillsRoot, 'alpha-skill'), { recursive: true });
    await writeFile(
      join(evalsRoot, 'alpha-skill', 'evals.json'),
      JSON.stringify({
        skill_name: 'alpha-skill',
        evals: [
          { id: 1, prompt: 'a prompt long enough to be a real case', expected_output: 'x', files: [], checks: [] },
          { id: 2, prompt: 'a second prompt long enough to be real', expected_output: 'y', files: [], checks: [] },
        ],
      }),
    );
    await writeFile(join(skillsRoot, 'alpha-skill', 'SKILL.md'), '# Alpha\nIRON LAW: never frontal.\n');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('plans one with-skill and one baseline job per eval case without touching the network', async () => {
    const res = await runGenerator([
      '--evals-root', evalsRoot,
      '--skills-root', skillsRoot,
      '--out', outputs,
      '--dry-run',
    ]);
    expect(res.code).toBe(0);
    const plan = JSON.parse(res.stdout);
    expect(plan.jobs).toHaveLength(4);
    const withJob = plan.jobs.find((j: { skill: string; id: number; variant: string }) => j.skill === 'alpha-skill' && j.id === 1 && j.variant === 'with');
    const withoutJob = plan.jobs.find((j: { skill: string; id: number; variant: string }) => j.skill === 'alpha-skill' && j.id === 1 && j.variant === 'without');
    expect(withJob.outPath).toBe(join(outputs, 'alpha-skill', '1.md'));
    expect(withoutJob.outPath).toBe(join(outputs, 'alpha-skill', '1.without.md'));
    expect(withJob.hasSkillText).toBe(true);
    expect(withoutJob.hasSkillText).toBe(false);
  });

  it('exits 2 when a skill has no eval definitions', async () => {
    await rm(join(evalsRoot, 'alpha-skill', 'evals.json'));
    const res = await runGenerator([
      '--evals-root', evalsRoot,
      '--skills-root', skillsRoot,
      '--out', outputs,
      '--dry-run',
    ]);
    expect(res.code).toBe(2);
  });

  it('exits 2 when a skill has no SKILL.md', async () => {
    await rm(join(skillsRoot, 'alpha-skill', 'SKILL.md'));
    const res = await runGenerator([
      '--evals-root', evalsRoot,
      '--skills-root', skillsRoot,
      '--out', outputs,
      '--dry-run',
    ]);
    expect(res.code).toBe(2);
  });

  it('never prints credential values, only key names', async () => {
    const res = await runGenerator([
      '--evals-root', evalsRoot,
      '--skills-root', skillsRoot,
      '--out', outputs,
      '--dry-run',
    ]);
    expect(res.stdout).not.toMatch(/AIza/);
    expect(res.stderr).not.toMatch(/AIza/);
  });
});

describe('skills-generate output layout', () => {
  let root: string;
  let evalsRoot: string;
  let skillsRoot: string;
  let outputs: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-skills-gen2-'));
    evalsRoot = join(root, 'evals');
    skillsRoot = join(root, 'skills');
    outputs = join(root, 'outputs');
    await mkdir(join(evalsRoot, 'beta-skill'), { recursive: true });
    await mkdir(join(skillsRoot, 'beta-skill'), { recursive: true });
    await writeFile(
      join(evalsRoot, 'beta-skill', 'evals.json'),
      JSON.stringify({
        skill_name: 'beta-skill',
        evals: [{ id: 7, prompt: 'one case only, long enough', expected_output: 'z', files: [], checks: [] }],
      }),
    );
    await writeFile(join(skillsRoot, 'beta-skill', 'SKILL.md'), '# Beta\n');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes both variants to disk in stub mode so the grader can read them', async () => {
    const res = await runGenerator([
      '--evals-root', evalsRoot,
      '--skills-root', skillsRoot,
      '--out', outputs,
      '--stub',
    ]);
    expect(res.code).toBe(0);
    const withText = await readFile(join(outputs, 'beta-skill', '7.md'), 'utf8');
    const withoutText = await readFile(join(outputs, 'beta-skill', '7.without.md'), 'utf8');
    // Stub mode proves the plumbing: the with-skill body must carry the skill
    // text so a real provider call would see it, the baseline must not.
    expect(withText).toContain('# Beta');
    expect(withoutText).not.toContain('# Beta');
    expect(withoutText).toContain('one case only');
  });
});
