// test/tools/render_batch.test.ts — bounded-concurrency, resumable batch render.
// Fixture-injected: OmniVideoLane.fromConfig is stubbed with a scripted fake
// lane; real ffmpeg/ffprobe run for probe + signal QC (GEMINI_API_KEY empty →
// signal-only QC: clean → needs_review, black → rejected).
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { execFile as execFileCb } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { writeJsonAtomic } from '../../src/store/fs.js';
import { OmniVideoLane } from '../../src/lanes/omni_video.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

const execFile = promisify(execFileCb);

let fixtureDir: string;
let validMp4: Buffer;
let blackMp4: Buffer;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), 'fsm-batch-fixtures-'));
  const validPath = join(fixtureDir, 'valid.mp4');
  const blackPath = join(fixtureDir, 'black.mp4');
  await execFile('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    validPath,
  ]);
  await execFile('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'color=c=black:size=320x180:rate=24:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    blackPath,
  ]);
  validMp4 = await readFile(validPath);
  blackMp4 = await readFile(blackPath);
}, 20_000);

afterAll(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
});

interface FakeJobState {
  polls: number;
  fail: boolean;
  completeAfter: number;
  resultCalls: number;
}

interface LaneOptions {
  completeAfter?: number;
  failActions?: string[];
  firstResultMp4?: Buffer;
  laterResultMp4?: Buffer;
  estimate?: number;
  cost?: number;
  onSubmit?: (req: Record<string, unknown>, jobId: string, state: ReturnType<typeof makeLane>['state']) => void;
}

function makeLane(opts: LaneOptions = {}) {
  const state = {
    submits: [] as Array<Record<string, unknown>>,
    statusCalls: 0,
    resultCalls: 0,
    active: 0,
    maxActive: 0,
    jobs: new Map<string, FakeJobState>(),
    seq: 0,
  };
  let failActions = new Set(opts.failActions ?? []);
  const lane = {
    cameraVocabulary: 'named' as const,
    verifyModel: async () => 'gemini-omni-1.2-flash',
    estimatePrice: () => opts.estimate ?? 0.2778,
    submit: async (req: Record<string, unknown>) => {
      state.seq += 1;
      const jobId = `job_omni_${state.seq}`;
      const prompt = String(req.prompt ?? '');
      const fail = [...failActions].some((a) => prompt.includes(a));
      state.jobs.set(jobId, {
        polls: 0,
        fail,
        completeAfter: opts.completeAfter ?? 1,
        resultCalls: 0,
      });
      state.submits.push(req);
      state.active += 1;
      state.maxActive = Math.max(state.maxActive, state.active);
      opts.onSubmit?.(req, jobId, state);
      return { jobId, durationS: req.durationS, quality: req.quality };
    },
    status: async (ref: { jobId: string }) => {
      state.statusCalls += 1;
      let j = state.jobs.get(ref.jobId);
      if (!j) {
        // Adopted job seeded into jobs.json before the batch.
        j = { polls: 0, fail: false, completeAfter: 1, resultCalls: 0 };
        state.jobs.set(ref.jobId, j);
        state.active += 1;
        state.maxActive = Math.max(state.maxActive, state.active);
      }
      j.polls += 1;
      if (j.fail) return { status: 'failed' as const, progress: 100, errorVerbatim: 'synthetic provider failure' };
      if (j.polls >= j.completeAfter) return { status: 'completed' as const, progress: 100 };
      return { status: 'in_progress' as const, progress: 50 };
    },
    result: async (ref: { jobId: string }) => {
      state.resultCalls += 1;
      const j = state.jobs.get(ref.jobId);
      if (j) {
        j.resultCalls += 1;
        state.active -= 1;
      }
      const data =
        state.resultCalls === 1 && opts.firstResultMp4
          ? opts.firstResultMp4
          : opts.laterResultMp4 ?? opts.firstResultMp4 ?? validMp4;
      return { data, jobId: ref.jobId, costUsd: opts.cost ?? 0.30, hasAudio: true };
    },
  };
  return {
    lane,
    state,
    setFailActions: (actions: string[]) => {
      failActions = new Set(actions);
    },
  };
}

describe('render_batch', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;
  let fake: ReturnType<typeof makeLane>;
  let fromConfigSpy: ReturnType<typeof vi.spyOn>;

  const rpc = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const isError = (res: unknown) => (res as { isError?: boolean }).isError === true;
  const textOf = (res: unknown) => (res as { content: Array<{ text: string }> }).content[0].text;
  const jsonOf = (res: unknown) => JSON.parse(textOf(res)) as Record<string, unknown>;

  async function setupFilm(filmId: string, opts: { budget?: number } = {}): Promise<void> {
    const created = await rpc('film_create', {
      film_id: filmId,
      title: 'Batch Test',
      logline: 'A batch render test film.',
      budget_usd: opts.budget ?? 50,
    });
    expect(isError(created), textOf(created)).toBe(false);
    const reg = await rpc('asset_register', {
      kind: 'location',
      asset_id: 'loc_a',
      descriptor: 'Sunlit kitchen table with wildflowers.',
      geo_block: 'Table centre; window camera-left.',
    });
    expect(isError(reg), textOf(reg)).toBe(false);
    const locDir = join(root, 'films', filmId, 'assets', 'locations', 'loc_a');
    await mkdir(locDir, { recursive: true });
    await writeFile(join(locDir, 'plate.png'), REAL_PNG_BYTES);
  }

  async function addShot(
    filmId: string,
    id: string,
    action: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const res = await rpc('shot_create', {
      film_id: filmId,
      id,
      sequence: 'seq01',
      action,
      geo_block: 'Table centre; window camera-left.',
      refs: [{ asset_id: 'loc_a', role: 'location' }],
      camera: { lens: '35mm', move: 'slow push-in', reason: 'hold the moment' },
      duration_s: 4,
      ...extra,
    });
    expect(isError(res), textOf(res)).toBe(false);
  }

  async function jobsJson(filmId: string): Promise<Record<string, unknown>[]> {
    return JSON.parse(await readFile(join(root, 'films', filmId, 'jobs.json'), 'utf8')) as Record<string, unknown>[];
  }
  async function filmJson(filmId: string): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(join(root, 'films', filmId, 'film.json'), 'utf8')) as Record<string, unknown>;
  }
  async function ledgerLines(filmId: string): Promise<Record<string, unknown>[]> {
    const raw = await readFile(join(root, 'films', filmId, 'ledger.jsonl'), 'utf8');
    return raw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-batch-'));
    vi.stubEnv('STUDIO_LIVE', '1');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '');
    vi.stubEnv('GCP_PROJECT_ID', '');
    fake = makeLane();
    fromConfigSpy = vi.spyOn(OmniVideoLane, 'fromConfig').mockResolvedValue(fake.lane as never);
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('submits, polls and downloads every shot with bounded concurrency, one shared lane, and reconciled spend', async () => {
    await setupFilm('film_batch');
    await addShot('film_batch', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_batch', 's02', 'The daughter lifts the glass to her lips.');
    await addShot('film_batch', 's03', 'The mother wipes the table with a cloth.');
    await addShot('film_batch', 's04', 'The daughter laughs and covers her mouth.');
    fake = makeLane({ completeAfter: 2 });
    fromConfigSpy.mockResolvedValue(fake.lane as never);

    const res = await rpc('render_batch', {
      film_id: 'film_batch',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);

    expect(summary.total).toBe(4);
    expect(summary.submitted).toBe(4);
    expect(summary.completed).toBe(4);
    expect(summary.failed).toBe(0);
    expect(summary.skipped).toBe(0);
    expect(summary.total_cost_usd).toBeCloseTo(1.2, 6);
    expect(summary.budget_exceeded).toBe(false);

    const results = summary.results as Array<Record<string, unknown>>;
    expect(results.map((r) => r.shot_id)).toEqual(['s01', 's02', 's03', 's04']);
    for (const r of results) {
      expect(r.status).toBe('completed');
      expect(r.qc_verdict).toBe('needs_review');
      expect(typeof r.artifact_path).toBe('string');
      expect(existsSync(r.artifact_path as string)).toBe(true);
    }

    // bounded concurrency: two workers in flight, never more
    expect(fake.state.maxActive).toBeLessThanOrEqual(2);
    expect(fake.state.maxActive).toBe(2);
    // one shared lane instance for the whole batch (one ADC token refresh)
    expect(fromConfigSpy).toHaveBeenCalledTimes(1);

    // money law: reserve at submit, reconcile to actual at download
    expect((await filmJson('film_batch')).spentUsd).toBeCloseTo(1.2, 6);
    const ledger = await ledgerLines('film_batch');
    expect(ledger.filter((l) => l.estimated === true)).toHaveLength(4);
    const reconciles = ledger.filter((l) => l.note === 'reconcile');
    expect(reconciles).toHaveLength(4);
    for (const line of reconciles) {
      expect(line.cost_usd).toBeCloseTo(0.0222, 6); // 0.30 actual − 0.2778 estimate
    }

    const jobs = await jobsJson('film_batch');
    expect(jobs).toHaveLength(4);
    for (const j of jobs) {
      expect(j.status).toBe('completed');
      expect(typeof j.artifact_path).toBe('string');
      expect(j.qc_verdict).toBe('needs_review');
    }
  }, 30_000);

  it('resume skips completed shots, adopts in-flight jobs, and submits only missing shots', async () => {
    await setupFilm('film_resume');
    await addShot('film_resume', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_resume', 's02', 'The daughter lifts the glass to her lips.');
    await addShot('film_resume', 's03', 'The mother wipes the table with a cloth.');
    const paths = studioPaths(root);

    // s01: already completed with a living artifact → skipped
    const doneDir = join(paths.filmDir('film_resume'), 'renders', 'job_done');
    await mkdir(doneDir, { recursive: true });
    const doneArtifact = join(doneDir, 'shot.mp4');
    await writeFile(doneArtifact, validMp4);
    // s02: in-flight job seeded in jobs.json → adopted, not resubmitted
    await writeJsonAtomic(paths.jobsPath('film_resume'), [
      {
        job_id: 'job_done',
        shot_id: 's01',
        lane: 'omni',
        status: 'completed',
        submitted_ts: new Date().toISOString(),
        prompt_version: 'omni-anatomy-v1',
        artifact_path: doneArtifact,
        actual_cost_usd: 0.28,
        qc_verdict: 'kept',
        qc_score: 9.5,
        qc_method: 'signal+vlm',
      },
      {
        job_id: 'job_inflight',
        shot_id: 's02',
        lane: 'omni',
        status: 'in_progress',
        submitted_ts: new Date().toISOString(),
        prompt_version: 'omni-anatomy-v1',
        requested_duration_s: 4,
        quality: 'standard',
      },
    ]);

    const res = await rpc('render_batch', {
      film_id: 'film_resume',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);

    expect(summary.total).toBe(3);
    expect(summary.skipped).toBe(1);
    expect(summary.resumed).toBe(1);
    expect(summary.submitted).toBe(1);
    expect(summary.completed).toBe(2);

    const results = summary.results as Array<Record<string, unknown>>;
    expect(results[0]).toMatchObject({
      shot_id: 's01',
      status: 'skipped',
      job_id: 'job_done',
      artifact_path: doneArtifact,
      qc_verdict: 'kept',
      reason: 'already_completed',
    });
    expect(results[1]).toMatchObject({ shot_id: 's02', status: 'completed', job_id: 'job_inflight' });
    expect(results[2]).toMatchObject({ shot_id: 's03', status: 'completed' });
    expect(results[2].job_id).not.toBe('job_inflight');

    // only s03 was actually submitted; s02 was adopted
    expect(fake.state.submits).toHaveLength(1);
    expect(fake.state.submits[0].prompt as string).toContain('wipes the table');
    expect(fromConfigSpy).toHaveBeenCalledTimes(1);

    // prior spend on skipped s01 is not counted as this batch's cost
    expect(summary.total_cost_usd).toBeCloseTo(0.6, 6); // s02 + s03 downloads

    const jobs = await jobsJson('film_resume');
    const s02Job = jobs.find((j) => j.job_id === 'job_inflight');
    expect(s02Job).toMatchObject({ status: 'completed', qc_verdict: 'needs_review' });
    expect(typeof s02Job?.artifact_path).toBe('string');
  }, 30_000);

  it('waits for a continuous parent to download its tail frame before submitting the child', async () => {
    await setupFilm('film_cont');
    await addShot('film_cont', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_cont', 's02', 'The daughter lifts the glass to her lips.', { continuity: 'continuous' });

    let tailExistedAtSubmit = false;
    let childFirstFrame: { data?: Buffer } | undefined;
    fake = makeLane({
      completeAfter: 1,
      onSubmit: (req, _jobId, state) => {
        const prompt = String(req.prompt ?? '');
        if (!prompt.includes('lifts the glass')) return;
        const firstJobId = state.jobs.keys().next().value as string | undefined;
        if (firstJobId) {
          const tailPath = join(root, 'films', 'film_cont', 'renders', firstJobId, 'tail_frame.png');
          tailExistedAtSubmit = existsSync(tailPath);
        }
        childFirstFrame = req.firstFrame as { data?: Buffer } | undefined;
      },
    });
    fromConfigSpy.mockResolvedValue(fake.lane as never);

    const res = await rpc('render_batch', {
      film_id: 'film_cont',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);
    expect(summary.completed).toBe(2);
    expect(summary.failed).toBe(0);

    // child waited for parent download: tail_frame.png existed at child submit
    expect(tailExistedAtSubmit).toBe(true);
    // child was conditioned on the parent's tail frame (I2V chain)
    expect(childFirstFrame?.data).toBeInstanceOf(Buffer);
    expect(childFirstFrame!.data!.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }, 30_000);

  it('refunds a failed job, keeps going, and retries only when retry_failed is set', async () => {
    await setupFilm('film_fail');
    await addShot('film_fail', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_fail', 's02', 'The daughter lifts the glass to her lips.');
    fake = makeLane({ failActions: ['pours fresh milk'] });
    fromConfigSpy.mockResolvedValue(fake.lane as never);

    const first = await rpc('render_batch', {
      film_id: 'film_fail',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(first), textOf(first)).toBe(false);
    const s1 = jsonOf(first);
    expect(s1.completed).toBe(1);
    expect(s1.failed).toBe(1);
    const r1 = s1.results as Array<Record<string, unknown>>;
    expect(r1[0]).toMatchObject({ shot_id: 's01', status: 'failed', error: 'synthetic provider failure' });
    expect(r1[1]).toMatchObject({ shot_id: 's02', status: 'completed' });
    // failed job reserved then refunded: only s02's actual remains
    expect((await filmJson('film_fail')).spentUsd).toBeCloseTo(0.30, 6);
    const ledger1 = await ledgerLines('film_fail');
    expect(ledger1.some((l) => l.note === 'refund')).toBe(true);
    expect(ledger1.some((l) => l.tool === 'render_batch' && l.note === 'refund')).toBe(true);

    // second run without retry_failed: s01 stays failed, s02 skipped, no new submit
    const submitsBefore = fake.state.submits.length;
    const second = await rpc('render_batch', {
      film_id: 'film_fail',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(second), textOf(second)).toBe(false);
    const s2 = jsonOf(second);
    expect(s2.submitted).toBe(0);
    expect(s2.skipped).toBe(1);
    expect(s2.failed).toBe(1);
    expect(fake.state.submits.length).toBe(submitsBefore);

    // third run with retry_failed: s01 resubmits and completes, s02 skipped
    fake.setFailActions([]);
    const third = await rpc('render_batch', {
      film_id: 'film_fail',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
      retry_failed: true,
    });
    expect(isError(third), textOf(third)).toBe(false);
    const s3 = jsonOf(third);
    expect(s3.submitted).toBe(1);
    expect(s3.skipped).toBe(1);
    expect(s3.completed).toBe(1);
    expect(s3.failed).toBe(0);
    expect((await filmJson('film_fail')).spentUsd).toBeCloseTo(0.60, 6);
  }, 40_000);

  it('submit_only returns handles immediately; a later run adopts and completes them', async () => {
    await setupFilm('film_submit');
    await addShot('film_submit', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_submit', 's02', 'The daughter lifts the glass to her lips.');

    const sub = await rpc('render_batch', {
      film_id: 'film_submit',
      lane: 'omni',
      submit_only: true,
    });
    expect(isError(sub), textOf(sub)).toBe(false);
    const s1 = jsonOf(sub);
    expect(s1.submitted).toBe(2);
    expect(s1.pending).toBe(2);
    expect(s1.completed).toBe(0);
    expect(fake.state.statusCalls).toBe(0);
    const res1 = s1.results as Array<Record<string, unknown>>;
    expect(res1.every((r) => r.status === 'pending' && typeof r.job_id === 'string')).toBe(true);

    const jobsAfterSubmit = await jobsJson('film_submit');
    expect(jobsAfterSubmit).toHaveLength(2);
    expect(jobsAfterSubmit.every((j) => j.status === 'pending')).toBe(true);

    const run = await rpc('render_batch', {
      film_id: 'film_submit',
      lane: 'omni',
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(run), textOf(run)).toBe(false);
    const s2 = jsonOf(run);
    expect(s2.resumed).toBe(2);
    expect(s2.submitted).toBe(0);
    expect(s2.completed).toBe(2);
    expect(fake.state.submits).toHaveLength(2); // no new submits — adopted
  }, 30_000);

  it('retakes a QC-rejected take via repair_shot lineage up to max_retakes', async () => {
    await setupFilm('film_retake');
    await addShot('film_retake', 's01', 'The mother pours fresh milk into a glass.');
    fake = makeLane({ firstResultMp4: blackMp4, laterResultMp4: validMp4 });
    fromConfigSpy.mockResolvedValue(fake.lane as never);

    const res = await rpc('render_batch', {
      film_id: 'film_retake',
      lane: 'omni',
      poll_interval_ms: 50,
      timeout_s: 30,
      max_retakes: 1,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);
    expect(summary.submitted).toBe(2);
    expect(summary.retakes).toBe(1);
    expect(summary.completed).toBe(1);
    expect(summary.rejected).toBe(0);
    expect(summary.total_cost_usd).toBeCloseTo(0.60, 6);

    const jobs = await jobsJson('film_retake');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ status: 'completed', qc_verdict: 'rejected' });
    expect(jobs[1]).toMatchObject({ status: 'completed', qc_verdict: 'needs_review', parent_job_id: jobs[0].job_id });

    const ledger = await ledgerLines('film_retake');
    const submits = ledger.filter((l) => l.estimated === true);
    expect(submits).toHaveLength(2);
    expect(submits[0].tool).toBe('render_shot');
    expect(submits[1].tool).toBe('repair_shot');
    expect(submits[1].parent_job_id).toBe(jobs[0].job_id);
  }, 30_000);

  it('stops submitting on budget exhaustion and marks the remaining shots skipped', async () => {
    await setupFilm('film_budget', { budget: 0.1 });
    await addShot('film_budget', 's01', 'The mother pours fresh milk into a glass.');
    await addShot('film_budget', 's02', 'The daughter lifts the glass to her lips.');

    const res = await rpc('render_batch', {
      film_id: 'film_budget',
      lane: 'omni',
      concurrency: 1,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);
    expect(summary.budget_exceeded).toBe(true);
    expect(summary.submitted).toBe(0);
    expect(summary.failed).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(fake.state.submits).toHaveLength(0);
    const results = summary.results as Array<Record<string, unknown>>;
    expect(results[0].status).toBe('failed');
    expect(results[1]).toMatchObject({ status: 'skipped', reason: 'budget_exceeded' });
    expect((await filmJson('film_budget')).spentUsd ?? 0).toBe(0);
  });

  it('refuses unknown shot ids before any spend', async () => {
    await setupFilm('film_val');
    await addShot('film_val', 's01', 'The mother pours fresh milk into a glass.');

    const res = await rpc('render_batch', {
      film_id: 'film_val',
      shot_ids: ['s01', 's_missing'],
      lane: 'omni',
    });
    expect(isError(res)).toBe(true);
    expect(textOf(res)).toContain('s_missing');
    expect(fake.state.submits).toHaveLength(0);
    expect((await filmJson('film_val')).spentUsd ?? 0).toBe(0);
  });

  it('refuses a film with no shots', async () => {
    await rpc('film_create', { film_id: 'film_empty', title: 'Empty', logline: 'No shots.', budget_usd: 10 });
    const res = await rpc('render_batch', { film_id: 'film_empty', lane: 'omni' });
    expect(isError(res)).toBe(true);
    expect(textOf(res)).toContain('has no shots');
  });

  it('use_identity_refs passes approved character sheet + location plate to unchained Omni shots while chained shots stay on tail_frame', async () => {
    await setupFilm('film_refs');
    const regChar = await rpc('asset_register', {
      kind: 'character',
      asset_id: 'hero_a',
      descriptor: 'Weathered boatman in a faded blue wool coat.',
      voice: 'Low, steady.',
      acting: 'Restrained.',
    });
    expect(isError(regChar), textOf(regChar)).toBe(false);
    const charDir = join(root, 'films', 'film_refs', 'assets', 'characters', 'hero_a');
    await mkdir(charDir, { recursive: true });
    await writeFile(join(charDir, 'sheet.png'), REAL_PNG_BYTES);

    await addShot('film_refs', 's01', 'The boatman steps onto the dock.', {
      refs: [
        { asset_id: 'hero_a', role: 'character' },
        { asset_id: 'loc_a', role: 'location' },
      ],
    });
    await addShot('film_refs', 's02', 'The boatman raises his lantern.', {
      refs: [
        { asset_id: 'hero_a', role: 'character' },
        { asset_id: 'loc_a', role: 'location' },
      ],
      continuity: 'continuous',
      chain_from_shot_id: 's01',
    });

    const res = await rpc('render_batch', {
      film_id: 'film_refs',
      lane: 'omni',
      use_identity_refs: true,
      concurrency: 2,
      poll_interval_ms: 50,
      timeout_s: 30,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);
    expect(summary.completed).toBe(2);
    expect(fake.state.submits).toHaveLength(2);
    // s01 (unchained) carries referenceImages and NO firstFrame.
    const sub1 = fake.state.submits[0];
    expect(Array.isArray(sub1.referenceImages)).toBe(true);
    expect((sub1.referenceImages as unknown[]).length).toBe(2);
    expect(sub1.firstFrame).toBeUndefined();
    // s02 (chained) carries firstFrame (tail_frame.png) and NO referenceImages.
    const sub2 = fake.state.submits[1];
    expect(sub2.firstFrame).toBeDefined();
    expect(sub2.referenceImages).toBeUndefined();
  }, 30_000);

  it('submit_only submits shots concurrently up to concurrency', async () => {
    await setupFilm('film_fast_submit');
    for (let i = 1; i <= 4; i += 1) {
      await addShot('film_fast_submit', `s0${i}`, `Action beat ${i}.`);
    }
    let inFlight = 0;
    let maxInFlight = 0;
    const origSubmit = fake.lane.submit;
    fake.lane.submit = async (req: Record<string, unknown>) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 80));
      try {
        return await origSubmit(req);
      } finally {
        inFlight -= 1;
      }
    };

    const res = await rpc('render_batch', {
      film_id: 'film_fast_submit',
      lane: 'omni',
      submit_only: true,
      concurrency: 4,
    });
    expect(isError(res), textOf(res)).toBe(false);
    const summary = jsonOf(res);
    expect(summary.submitted).toBe(4);
    expect(summary.pending).toBe(4);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
  }, 30_000);
});
