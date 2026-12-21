import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { runAutonomousProduction, type AutonomousProductionGoal } from '../../src/harness/runner.js';
import { studioPaths } from '../../src/store/paths.js';
import { readJson, writeJsonAtomic } from '../../src/store/fs.js';
import type { ShotRecord } from '../../src/store/shot.js';

const execFile = promisify(execFileCb);

function makeSampleGoal(filmId = 'film_auto_01'): AutonomousProductionGoal {
  return {
    film_id: filmId,
    title: 'The Great Neanderthal Awakening',
    logline: 'Grok tries to microwave mammoth steak in a time portal',
    budget_usd: 150,
    niche: 'episodic_skit_comedy',
    aspect_ratio: '9:16',
    target_model: 'minimax-h3',
    characters: [
      {
        asset_id: 'char_grok',
        descriptor: 'muscular Neanderthal in mammoth fur pelt with wild dark hair',
        voice: { pitch: 0.85, speed: 1.0, timbre: 'gravelly' },
      },
    ],
    location: {
      asset_id: 'loc_prehistoric_cave',
      descriptor: 'torch-lit prehistoric cave with ancient wall art',
      geo_block: 'hearth on west wall, cave mouth facing east with morning mist',
    },
    shots: [
      {
        id: 'shot_01',
        action: 'Grok sniffs the humming microwave with intense feral suspicion.',
        camera: { lens: '24mm', move: 'push in', reason: 'capturing curious eye-darts' },
        duration_s: 4,
        continuity: 'cut',
      },
      {
        id: 'shot_02',
        action: 'The microwave dings; Grok shrieks and dives behind a boulder.',
        camera: { lens: '24mm', move: 'camera jolt and tilt down', reason: 'comedic panic reaction' },
        duration_s: 4,
        continuity: 'continuous',
        chain_from_shot_id: 'shot_01',
      },
    ],
  };
}

describe('Hermes-Style Autonomous Studio Harness Runner', () => {
  let root: string;
  let prevStudioLive: string | undefined;
  let prevGeminiKey: string | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-harness-'));
    prevStudioLive = process.env.STUDIO_LIVE;
    prevGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.STUDIO_LIVE;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (prevStudioLive !== undefined) process.env.STUDIO_LIVE = prevStudioLive;
    else delete process.env.STUDIO_LIVE;
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    else delete process.env.GEMINI_API_KEY;
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('truthfully returns STAGED_AWAITING_RENDERS and qc_audit_passed=false when rendered MP4 takes are missing', async () => {
    const goal = makeSampleGoal('film_auto_stage');
    const report = await runAutonomousProduction(goal, root);

    expect(report.status).toBe('STAGED_AWAITING_RENDERS');
    expect(report.film_id).toBe('film_auto_stage');
    expect(report.total_shots).toBe(2);
    expect(report.total_runtime_s).toBe(8);
    expect(report.otio_timeline_path).toContain('.otio');
    expect(report.fcpxml_timeline_path).toContain('.fcpxml');
    expect(report.rough_cut_path).toBeUndefined();
    expect(report.qc_audit_passed).toBe(false);
    expect(report.qc_issues.length).toBeGreaterThanOrEqual(2);
  });

  it('returns COMPLETED and qc_audit_passed=true when real FFmpeg takes pass auditTake and rough_cut.mp4 decodes cleanly', async () => {
    const goal = makeSampleGoal('film_auto_done');

    // Stage 1: create film, shots, and initial timeline
    const staged = await runAutonomousProduction(goal, root);
    expect(staged.status).toBe('STAGED_AWAITING_RENDERS');

    // Render real moving textured MP4 takes for both shots
    const paths = studioPaths(root);
    await mkdir(join(paths.rendersDir('film_auto_done'), 'job_s01'), { recursive: true });
    await mkdir(join(paths.rendersDir('film_auto_done'), 'job_s02'), { recursive: true });

    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=24:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      join(paths.rendersDir('film_auto_done'), 'job_s01', 'shot.mp4'),
    ]);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=520:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      join(paths.rendersDir('film_auto_done'), 'job_s02', 'shot.mp4'),
    ]);

    const s1 = await readJson<ShotRecord>(paths.shotPath('film_auto_done', 'shot_01'));
    s1.takes = [{ jobId: 'job_s01', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_done', 'shot_01'), s1);

    const s2 = await readJson<ShotRecord>(paths.shotPath('film_auto_done', 'shot_02'));
    s2.takes = [{ jobId: 'job_s02', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_done', 'shot_02'), s2);

    // jobs.json holds the settled truth from an earlier download: needs_review.
    // The runner's re-audit (VLM mocked to all-pass below) must upgrade it to kept
    // in jobs.json, or the assemble seal would keep refusing the cut.
    await writeJsonAtomic(paths.jobsPath('film_auto_done'), [
      {
        job_id: 'job_s01', shot_id: 'shot_01', lane: 'vultr', status: 'completed',
        submitted_ts: '2026-12-20T00:00:00.000Z', prompt_version: 'v1',
        qc_verdict: 'needs_review', qc_score: null, qc_method: 'signal', qc_issues: [],
      },
      {
        job_id: 'job_s02', shot_id: 'shot_02', lane: 'vultr', status: 'completed',
        submitted_ts: '2026-12-20T00:01:00.000Z', prompt_version: 'v1',
        qc_verdict: 'needs_review', qc_score: null, qc_method: 'signal', qc_issues: [],
      },
    ]);

    // Stage 2: run autonomous production again to audit takes, assemble rough_cut.mp4, and finalize.
    // The honest gate keeps a take only on a VLM verdict -> arm the structured critic.
    process.env.GEMINI_API_KEY = 'test-key';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const dims: Record<string, string> = {};
      for (const d of [
        'subject_present', 'identity_match', 'wardrobe_match', 'hands_anomaly', 'invented_props',
        'framing_match', 'screen_direction', 'action_match', 'lighting_match', 'motion_naturalness',
        'end_state_match',
      ]) dims[d] = 'pass';
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ ...dims, reasons: [] }) }] } }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
        }),
        { status: 200 },
      );
    });
    const report = await runAutonomousProduction(goal, root);

    expect(report.qc_issues).toEqual([]);
    expect(report.status).toBe('COMPLETED');
    expect(report.qc_audit_passed).toBe(true);

    // One truth: the audit verdict landed in takes[] and in jobs.json...
    const pathsAfter = studioPaths(root);
    const shotAfter = JSON.parse(await readFile(pathsAfter.shotPath('film_auto_done', 'shot_01'), 'utf8'));
    expect(shotAfter.takes[0].verdict).toBe('kept');
    const jobsAfter = JSON.parse(await readFile(pathsAfter.jobsPath('film_auto_done'), 'utf8'));
    expect(jobsAfter.find((j: { job_id: string }) => j.job_id === 'job_s01').qc_verdict).toBe('kept');
    // ...and the paid audit was billed on the ledger.
    const ledger = (await readFile(pathsAfter.ledgerPath('film_auto_done'), 'utf8'))
      .trim().split('\n').map((l) => JSON.parse(l));
    expect(ledger.some((l: { tool?: string }) => l.tool === 'qc_vision_audit')).toBe(true);
    expect(report.rough_cut_path).toContain('rough_cut.mp4');

    const st = await stat(report.rough_cut_path!);
    expect(st.isFile()).toBe(true);

    const { stdout } = await execFile('ffprobe', [
      '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', report.rough_cut_path!,
    ]);
    const probe = JSON.parse(stdout);
    const vStream = probe.streams.find((s: any) => s.codec_type === 'video');
    expect(vStream).toBeDefined();
    expect(Number(probe.format.duration)).toBeGreaterThanOrEqual(1.8);
  }, 20_000);

  it('returns FAILED and qc_audit_passed=false when a rendered take is solid black and fails auditTake', async () => {
    const goal = makeSampleGoal('film_auto_qc_fail');
    await runAutonomousProduction(goal, root);

    const paths = studioPaths(root);
    await mkdir(join(paths.rendersDir('film_auto_qc_fail'), 'job_bad'), { recursive: true });
    await mkdir(join(paths.rendersDir('film_auto_qc_fail'), 'job_good'), { recursive: true });

    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=black:size=360x640:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(paths.rendersDir('film_auto_qc_fail'), 'job_bad', 'shot.mp4'),
    ]);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(paths.rendersDir('film_auto_qc_fail'), 'job_good', 'shot.mp4'),
    ]);

    const s1 = await readJson<ShotRecord>(paths.shotPath('film_auto_qc_fail', 'shot_01'));
    s1.takes = [{ jobId: 'job_bad', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_qc_fail', 'shot_01'), s1);

    const s2 = await readJson<ShotRecord>(paths.shotPath('film_auto_qc_fail', 'shot_02'));
    s2.takes = [{ jobId: 'job_good', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_qc_fail', 'shot_02'), s2);

    const report = await runAutonomousProduction(goal, root);

    expect(report.status).toBe('FAILED');
    expect(report.qc_audit_passed).toBe(false);
    expect(report.rough_cut_path).toBeUndefined();
    expect(report.qc_issues.some((i) => i.includes('shot_01'))).toBe(true);
  }, 20_000);

  it('resolves per-shot character sheet and location plate from shot.refs before falling back to goal defaults', async () => {
    const goal = makeSampleGoal('film_auto_refs');
    goal.characters!.push({
      asset_id: 'char_two',
      descriptor: 'Second character in crimson coat',
      voice: { pitch: 1.05, speed: 1.0, timbre: 'clear' },
    });
    await runAutonomousProduction(goal, root);

    const paths = studioPaths(root);
    await writeFile(join(paths.assetDir('film_auto_refs', 'characters', 'char_grok'), 'sheet.png'), Buffer.from('SHEET_ONE_DATA'));
    await writeFile(join(paths.assetDir('film_auto_refs', 'characters', 'char_two'), 'sheet.png'), Buffer.from('SHEET_TWO_UNIQUE'));
    await writeFile(join(paths.assetDir('film_auto_refs', 'locations', 'loc_prehistoric_cave'), 'plate.png'), Buffer.from('PLATE_MAIN_DATA'));

    await mkdir(join(paths.rendersDir('film_auto_refs'), 'job_r1'), { recursive: true });
    await mkdir(join(paths.rendersDir('film_auto_refs'), 'job_r2'), { recursive: true });
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(paths.rendersDir('film_auto_refs'), 'job_r1', 'shot.mp4'),
    ]);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(paths.rendersDir('film_auto_refs'), 'job_r2', 'shot.mp4'),
    ]);

    const s1 = await readJson<ShotRecord>(paths.shotPath('film_auto_refs', 'shot_01'));
    s1.refs = [{ assetId: 'char_two', role: 'character' }, { assetId: 'loc_prehistoric_cave', role: 'location' }];
    s1.takes = [{ jobId: 'job_r1', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_refs', 'shot_01'), s1);

    const s2 = await readJson<ShotRecord>(paths.shotPath('film_auto_refs', 'shot_02'));
    s2.takes = [{ jobId: 'job_r2', verdict: 'pending' }];
    await writeJsonAtomic(paths.shotPath('film_auto_refs', 'shot_02'), s2);

    process.env.STUDIO_LIVE = '1';
    process.env.GEMINI_API_KEY = 'test-key';
    const vlmBodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      vlmBodies.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      subject_present: 'pass', identity_match: 'pass', wardrobe_match: 'pass',
                      hands_anomaly: 'pass', invented_props: 'pass', framing_match: 'pass',
                      screen_direction: 'pass', action_match: 'pass', lighting_match: 'pass',
                      motion_naturalness: 'pass', end_state_match: 'pass',
                      reasons: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const report = await runAutonomousProduction(goal, root);
    expect(report.status).toBe('COMPLETED');
    const sheetTwoB64 = Buffer.from('SHEET_TWO_UNIQUE').toString('base64');
    const shot1Body = vlmBodies.find((b) => b.includes('shot_01'));
    expect(shot1Body).toBeDefined();
    expect(shot1Body).toContain(sheetTwoB64);
  }, 20_000);
});
