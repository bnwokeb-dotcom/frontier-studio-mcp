import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SKILLS = resolve(process.cwd(), '.agents/skills');
const SCRIPTS = {
  retention: join(SKILLS, 'mythic-story-architect/scripts/retention_scorer.py'),
  continuity: join(SKILLS, 'creature-character-designer/scripts/continuity_ledger.py'),
  bond: join(SKILLS, 'creature-character-designer/scripts/bond_ledger.py'),
  dialogue: join(SKILLS, 'subtext-screenplay-writer/scripts/dialogue_scanner.py'),
  compiler: join(SKILLS, 'mythic-cinematographer-dp/scripts/prompt_compiler.py'),
  audio: join(SKILLS, 'soundstage-post-supervisor/scripts/audio_qc.py'),
  titles: join(SKILLS, 'youtube-packaging-director/scripts/title_generator.py'),
};

async function probe(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args);
    return true;
  } catch {
    return false;
  }
}

async function detectPython(): Promise<string | null> {
  for (const candidate of ['python3', 'python']) {
    if (await probe(candidate, ['--version'])) return candidate;
  }
  return null;
}

const python = await detectPython();
const hasFfmpeg = await probe('ffmpeg', ['-version']);

async function runScript(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { cwd, maxBuffer: 4 * 1024 * 1024 });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

describe.skipIf(!python)('production skill gates (python)', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fsm-skill-scripts-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function json(name: string, value: unknown): Promise<string> {
    const p = join(dir, name);
    await writeFile(p, JSON.stringify(value));
    return p;
  }

  it('retention_scorer passes a dense beat sheet and fails a thin one', async () => {
    const good = await json('good.json', {
      film_id: 'iron_vigil',
      runtime_s: 1330,
      beats: [
        { t: 6, type: 'wrongness', note: 'ice not melting' },
        { t: 30, type: 'loop_open', id: 'L1' },
        { t: 40, type: 'plant', id: 'P1' },
        { t: 50, type: 'cost' },
        { t: 55, type: 'cost' },
        { t: 60, type: 'plant', id: 'P2' },
        { t: 70, type: 'plant', id: 'P3' },
        { t: 80, type: 'loop_close', id: 'L1' },
        { t: 90, type: 'care_labour' },
        { t: 100, type: 'reveal' },
        { t: 200, type: 'payoff', id: 'P1' },
        { t: 220, type: 'payoff', id: 'P2' },
        { t: 240, type: 'payoff', id: 'P3' },
        { t: 1290, type: 'unpaid_debt' },
      ],
    });
    const ok = await runScript(python!, [SCRIPTS.retention, good, '--min-score', '70']);
    expect(ok.code).toBe(0);
    const report = JSON.parse(ok.stdout);
    expect(report.passed).toBe(true);
    expect(report.score).toBe(100);

    const thin = await json('thin.json', {
      film_id: 'thin',
      runtime_s: 1200,
      beats: [{ t: 600, type: 'reveal' }],
    });
    const bad = await runScript(python!, [SCRIPTS.retention, thin, '--min-score', '70']);
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.stdout).passed).toBe(false);
  });

  it('continuity_ledger passes valid prop math and catches math, anachronism, and cast overflow', async () => {
    const valid = await json('ledger-ok.json', {
      forbidden_modern_or_anachronistic: { mother: ['wristwatch'] },
      scenes: [
        {
          scene_id: 's1',
          props: { falcon: { in: 3, gained: 0, lost: 0, destroyed: 1, out: 2 } },
          wardrobe: { mother: ['boiled wool cloak'] },
          max_foreground_subjects: 2,
        },
        {
          scene_id: 's2',
          props: { falcon: { in: 2, gained: 0, lost: 1, destroyed: 0, out: 1 } },
          wardrobe: { mother: ['boiled wool cloak'] },
          max_foreground_subjects: 2,
        },
      ],
    });
    const ok = await runScript(python!, [SCRIPTS.continuity, valid]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).passed).toBe(true);

    const broken = await json('ledger-bad.json', {
      forbidden_modern_or_anachronistic: { mother: ['wristwatch'] },
      scenes: [
        {
          scene_id: 's1',
          props: { falcon: { in: 3, gained: 0, lost: 0, destroyed: 1, out: 2 } },
          wardrobe: { mother: ['wristwatch'] },
          max_foreground_subjects: 5,
        },
        {
          scene_id: 's2',
          props: { falcon: { in: 2, gained: 0, lost: 1, destroyed: 0, out: 2 } },
          max_foreground_subjects: 1,
        },
      ],
    });
    const bad = await runScript(python!, [SCRIPTS.continuity, broken]);
    expect(bad.code).toBe(1);
    const report = JSON.parse(bad.stdout);
    expect(report.passed).toBe(false);
    const joined = report.errors.join('\n');
    expect(joined).toMatch(/Prop math mismatch/);
    expect(joined).toMatch(/wristwatch/);
    expect(joined).toMatch(/Too many foreground subjects/);
  });

  it('bond_ledger passes a monotonic bond and flags missing trust and affection declarations', async () => {
    const valid = await json('bond-ok.json', {
      bond_id: 'fisher-amphibian',
      parties: ['fisher', 'amphibian'],
      asymmetry: { she_knows: true, he_knows: false },
      socially_forbidden: 'The Order forbids contact with lake creatures',
      beats: [
        { t: 1, type: 'cost', debt_after: -1, visible_to_other: true },
        { t: 2, type: 'cost', debt_after: -2, visible_to_other: false },
        { t: 3, type: 'care_labour', debt_after: -3 },
        { t: 4, type: 'irreversible_trust', debt_after: 1 },
      ],
      dialogue_lines: ['Hold the rope.'],
    });
    const ok = await runScript(python!, [SCRIPTS.bond, valid]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).passed).toBe(true);

    const broken = await json('bond-bad.json', {
      bond_id: 'broken',
      parties: ['fisher', 'amphibian'],
      asymmetry: { she_knows: false, he_knows: false },
      beats: [
        { t: 1, type: 'cost', debt_after: -1, visible_to_other: true },
        { t: 2, type: 'cost', debt_after: -2, visible_to_other: true },
      ],
      dialogue_lines: ['I love you.'],
    });
    const bad = await runScript(python!, [SCRIPTS.bond, broken]);
    expect(bad.code).toBe(1);
    const report = JSON.parse(bad.stdout);
    const codes = report.violations.map((v: { code: string }) => v.code);
    expect(codes).toContain('E009');
    expect(codes).toContain('E010');
    expect(codes).toContain('E011');
  });

  it('dialogue_scanner passes plain lines and flags antithesis and banned lexicon', async () => {
    const clean = await runScript(python!, [SCRIPTS.dialogue, '--line', 'Hold the rope. Don\'t let go.']);
    expect(clean.code).toBe(0);
    expect(JSON.parse(clean.stdout).passed).toBe(true);

    const antithesis = await runScript(python!, [
      SCRIPTS.dialogue,
      '--line',
      "These aren't containment seals, Kaer. They're tap-lines.",
    ]);
    expect(antithesis.code).toBe(1);
    expect(antithesis.stdout).toMatch(/antithesis-motto/);

    const lexicon = await runScript(python!, [SCRIPTS.dialogue, '--line', 'For centuries the Order held the seal.']);
    expect(lexicon.code).toBe(1);
    expect(lexicon.stdout).toMatch(/banned-lexicon/);
  });

  it('prompt_compiler emits per-model payloads and refuses schema violations', async () => {
    const good = await json('shot-ok.json', {
      shot_id: 's01',
      lens_job: 'dialogue',
      camera_move: 'locked',
      subject_verb: 'lifts the lantern toward the water',
      setting: 'a wet stone jetty before dawn',
      lighting: 'cold diffused overcast 5600K daylight',
      duration_s: 4,
      seed: 7,
      has_creature: false,
      chain_depth: 0,
    });
    const ok = await runScript(python!, [SCRIPTS.compiler, good, '--model', 'all']);
    expect(ok.code).toBe(0);
    const compiled = JSON.parse(ok.stdout);
    expect(compiled.compiled).toBe(true);
    expect(Object.keys(compiled.payloads).sort()).toEqual(['minimax_h3', 'nanobanana3', 'omni_flash', 'veo31']);

    const bad = await json('shot-bad.json', {
      shot_id: 's02',
      lens_job: 'dialogue',
      camera_move: ['push_in', 'pan_left'],
      subject_verb: 'runs',
      duration_s: 9,
      has_creature: true,
      lighting: 'masterpiece cinematic lighting',
    });
    const refused = await runScript(python!, [SCRIPTS.compiler, bad, '--model', 'all']);
    expect(refused.code).toBe(1);
    const report = JSON.parse(refused.stdout);
    expect(report.compiled).toBe(false);
    const joined = report.schema_errors.join('\n');
    expect(joined).toMatch(/camera moves declared/);
    expect(joined).toMatch(/banned token/);
    expect(joined).toMatch(/gesture_id/);
  });

  it('title_generator produces a passing title from a strong package and fails an unreachable threshold', async () => {
    const pkg = await json('package.json', {
      protagonist: 'A Lone Fisherman',
      place_or_force: 'the Forbidden Lake',
      creature_or_encounter: 'an Amphibian Woman',
      specific_detail: 'a drowned bronze bell',
      contradiction: 'The guardian is the source',
      number: '400',
      stake: 'She will drown if he leaves the shore',
      twist: 'the Order bled the lake',
      threat: 'the rising water',
      forbidden_rule: 'Never fish after dark',
      deadline: 'three nights',
      cost: 'his name',
      runtime_tag: 'Full Movie 4K',
    });
    const ok = await runScript(python!, [SCRIPTS.titles, pkg, '--top', '5', '--min-score', '55']);
    expect(ok.code).toBe(0);
    const report = JSON.parse(ok.stdout);
    expect(report.meets_threshold).toBe(true);
    expect(report.top.length).toBeGreaterThan(0);
    expect(report.top[0].title.length).toBeLessThanOrEqual(100);

    const impossible = await runScript(python!, [SCRIPTS.titles, pkg, '--min-score', '101']);
    expect(impossible.code).toBe(1);
  });

  it.skipIf(!hasFfmpeg)('audio_qc passes a real 48kHz stem and fails a silent placeholder', async () => {
    const tone = join(dir, 'tone.wav');
    const silent = join(dir, 'silent.wav');
    await runScript('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ar', '48000', '-ac', '1', tone]);
    await runScript('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', silent]);

    const ok = await runScript(python!, [SCRIPTS.audio, tone]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).passed).toBe(true);

    const bad = await runScript(python!, [SCRIPTS.audio, silent]);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toMatch(/E002/);
  });
});

describe('trigger_evals.json', () => {
  it('maps every production skill to at least one positive trigger with valid fields', async () => {
    const raw = await readFile(resolve(process.cwd(), '.agents/skills/trigger_evals.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      cases: { prompt: string; expected_skill: string; should_trigger: boolean }[];
    };
    expect(Array.isArray(parsed.cases)).toBe(true);
    expect(parsed.cases.length).toBeGreaterThanOrEqual(7);
    const skills = [
      'mythic-story-architect',
      'creature-character-designer',
      'subtext-screenplay-writer',
      'mythic-cinematographer-dp',
      'soundstage-post-supervisor',
      'youtube-packaging-director',
      'frontier-mcp-producer',
    ];
    const prompts = new Set<string>();
    for (const c of parsed.cases) {
      expect(typeof c.prompt).toBe('string');
      expect(c.prompt.length).toBeGreaterThan(20);
      expect(prompts.has(c.prompt)).toBe(false);
      prompts.add(c.prompt);
      expect(skills).toContain(c.expected_skill);
      expect(typeof c.should_trigger).toBe('boolean');
    }
    for (const skill of skills) {
      const positives = parsed.cases.filter((c) => c.expected_skill === skill && c.should_trigger);
      expect(positives.length, `no positive trigger case for ${skill}`).toBeGreaterThan(0);
      await access(join(SKILLS, skill, 'SKILL.md'));
    }
  });
});
