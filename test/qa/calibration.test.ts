// test/qa/calibration.test.ts — Calibration gate + reference-mutation proof.
//
// Phase 1 acceptance:
// - Confusion-matrix gate: 0 known-bad accepted as kept, <= 1 known kept rejected.
// - Recorded live Snow Wyrm calibration run must satisfy the gate.
// - Mutation proof: dropping the reference images from the critic request
//   changes the identity judgement (refs actually reach the VLM and steer it).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import {
  evaluateCalibration,
  type CalibrationObservation,
} from '../../src/qa/calibration.js';
import { auditTake, QC_DIMENSIONS } from '../../src/qa/critic.js';

const execFile = promisify(execFileCb);

function obs(
  id: string,
  expected: 'kept' | 'not_kept',
  verdict: 'kept' | 'rejected' | 'needs_review',
): CalibrationObservation {
  return {
    id,
    expected,
    verdict,
    score: verdict === 'needs_review' ? null : verdict === 'kept' ? 9.1 : 4.2,
    qcMethod: verdict === 'needs_review' ? 'signal' : 'signal+vlm',
  };
}

describe('calibration gate — confusion matrix thresholds', () => {
  it('passes when every known-bad is rejected and every known-kept is kept', () => {
    const res = evaluateCalibration([
      obs('bad_1', 'not_kept', 'rejected'),
      obs('bad_2', 'not_kept', 'rejected'),
      obs('good_1', 'kept', 'kept'),
      obs('good_2', 'kept', 'kept'),
    ]);

    expect(res.passed).toBe(true);
    expect(res.failures).toEqual([]);
    expect(res.matrix).toMatchObject({
      total: 4,
      expectedNotKept: 2,
      expectedKept: 2,
      falseKept: 0,
      correctlyRejected: 2,
      trueKept: 2,
      keptRejected: 0,
    });
  });

  it('fails on a single known-bad accepted as kept (0 tolerance) and names it', () => {
    const res = evaluateCalibration([
      obs('bad_flicker', 'not_kept', 'kept'),
      obs('bad_black', 'not_kept', 'rejected'),
      obs('good_1', 'kept', 'kept'),
    ]);

    expect(res.passed).toBe(false);
    expect(res.matrix.falseKept).toBe(1);
    expect(res.failures.join('\n')).toMatch(/bad_flicker/);
  });

  it('tolerates one known-kept rejection but fails on two', () => {
    const one = evaluateCalibration([
      obs('good_1', 'kept', 'kept'),
      obs('good_2', 'kept', 'rejected'),
      obs('bad_1', 'not_kept', 'rejected'),
    ]);
    expect(one.passed).toBe(true);
    expect(one.matrix.keptRejected).toBe(1);

    const two = evaluateCalibration([
      obs('good_1', 'kept', 'rejected'),
      obs('good_2', 'kept', 'rejected'),
      obs('good_3', 'kept', 'kept'),
      obs('bad_1', 'not_kept', 'rejected'),
    ]);
    expect(two.passed).toBe(false);
    expect(two.matrix.keptRejected).toBe(2);
    expect(two.failures.join('\n')).toMatch(/good_1/);
    expect(two.failures.join('\n')).toMatch(/good_2/);
  });

  it('counts deferred needs_review items without treating them as kept', () => {
    const res = evaluateCalibration([
      obs('bad_1', 'not_kept', 'needs_review'),
      obs('good_1', 'kept', 'needs_review'),
      obs('bad_2', 'not_kept', 'rejected'),
      obs('good_2', 'kept', 'kept'),
    ]);

    expect(res.passed).toBe(true);
    expect(res.matrix.badNeedsReview).toBe(1);
    expect(res.matrix.keptNeedsReview).toBe(1);
    expect(res.matrix.falseKept).toBe(0);
  });

  it('fails an empty corpus: zero evidence is never a pass', () => {
    const res = evaluateCalibration([]);
    expect(res.passed).toBe(false);
    expect(res.matrix.total).toBe(0);
    expect(res.failures.join('\n')).toMatch(/empty corpus/);
  });

  it('fails when there is no known-kept positive control', () => {
    const res = evaluateCalibration([obs('bad_1', 'not_kept', 'rejected'), obs('bad_2', 'not_kept', 'rejected')]);
    expect(res.passed).toBe(false);
    expect(res.failures.join('\n')).toMatch(/no known-kept positive controls/);
  });

  it('fails a critic that rejects everything: the tolerance may not consume every positive control', () => {
    const res = evaluateCalibration([
      obs('good_1', 'kept', 'rejected'),
      obs('bad_1', 'not_kept', 'rejected'),
    ]);
    // maxKeptRejected defaults to 1, but with a single positive control a
    // critic that rejects it has proven it keeps nothing.
    expect(res.passed).toBe(false);
    expect(res.failures.join('\n')).toMatch(/no positive control kept/);
  });

  it('fails when every positive control is deferred: needs_review proves nothing', () => {
    const res = evaluateCalibration([
      obs('good_1', 'kept', 'needs_review'),
      obs('good_2', 'kept', 'needs_review'),
      obs('bad_1', 'not_kept', 'rejected'),
    ]);
    expect(res.passed).toBe(false);
    expect(res.matrix.trueKept).toBe(0);
    expect(res.failures.join('\n')).toMatch(/no positive control kept/);
  });

  it('honours explicit tighter thresholds', () => {
    const res = evaluateCalibration(
      [obs('bad_1', 'not_kept', 'rejected'), obs('good_1', 'kept', 'rejected')],
      { maxFalseKept: 0, maxKeptRejected: 0 },
    );
    expect(res.passed).toBe(false);
    expect(res.failures.join('\n')).toMatch(/good_1/);
  });
});

describe('reference mutation proof — dropping refs changes the identity judgement', () => {
  let root: string;
  let mp4: string;
  let sheet: string;
  let capturedBodies: Array<Record<string, unknown>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-qc-mutation-'));
    mp4 = join(root, 'take.mp4');
    sheet = join(root, 'sheet.png');
    capturedBodies = [];

    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc=size=640x360:rate=24:duration=1.5',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      mp4,
    ]);
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=0x305070:size=96x96:duration=0.1',
      '-frames:v', '1',
      sheet,
    ]);

    // Simulated judge: identity is high ONLY when a character reference sheet
    // is actually present in the request. Every other dimension is steady.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedBodies.push(body);
      const contents = body.contents as Array<{ parts: Array<{ text?: string }> }> | undefined;
      const partTexts = (contents?.[0]?.parts ?? []).map((p) => p.text ?? '');
      const hasSheetRef = partTexts.some((t) => t.startsWith('REFERENCE CHARACTER 3-PANEL SHEET'));

      const dims: Record<string, string> = {};
      for (const d of QC_DIMENSIONS) dims[d] = 'pass';
      dims.identity_match = hasSheetRef ? 'pass' : 'absent';

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ ...dims, reasons: [] }) }] } }],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 120, totalTokenCount: 1120 },
        }),
        { status: 200 },
      );
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('with the reference sheet the take is kept; dropping the refs flips identity_match and rejects', async () => {
    const withRefs = await auditTake({
      mp4Path: mp4,
      shotId: 'shot_mut',
      expectedAction: 'Elara kneels by the hearth',
      durationS: 1.5,
      referenceSheetPath: sheet,
      criticApiKey: 'test-key',
    });

    const withoutRefs = await auditTake({
      mp4Path: mp4,
      shotId: 'shot_mut',
      expectedAction: 'Elara kneels by the hearth',
      durationS: 1.5,
      criticApiKey: 'test-key',
    });

    expect(capturedBodies).toHaveLength(2);
    const firstTexts = ((capturedBodies[0].contents as Array<{ parts: Array<{ text?: string }> }>)[0].parts ?? []).map(
      (p) => p.text ?? '',
    );
    const secondTexts = ((capturedBodies[1].contents as Array<{ parts: Array<{ text?: string }> }>)[0].parts ?? []).map(
      (p) => p.text ?? '',
    );
    expect(firstTexts.some((t) => t.startsWith('REFERENCE CHARACTER 3-PANEL SHEET'))).toBe(true);
    expect(secondTexts.some((t) => t.startsWith('REFERENCE CHARACTER 3-PANEL SHEET'))).toBe(false);

    expect(withRefs.dimensions?.identity_match).toBe(10);
    expect(withoutRefs.dimensions?.identity_match).toBe(0.5);
    expect(withRefs.verdict).toBe('kept');
    expect(withoutRefs.verdict).toBe('rejected');
  });
});

describe('recorded live Snow Wyrm calibration run', () => {
  const fixturePath = join(process.cwd(), 'test', 'fixtures', 'qc', 'snow_wyrm_calibration_2026-12-21.json');

  it('exists and passes the calibration gate (0 known-bad kept, <= 1 known-kept rejected)', async () => {
    expect(existsSync(fixturePath)).toBe(true);
    const run = JSON.parse(await readFile(fixturePath, 'utf8')) as {
      model: string;
      threshold: number;
      estimatedUsd: number;
      items: Array<{
        id: string;
        kind: string;
        expected: 'kept' | 'not_kept';
        verdict: 'kept' | 'rejected' | 'needs_review';
        score: number | null;
        qcMethod: 'signal' | 'signal+vlm';
        dimensions?: Record<string, number>;
        vlm?: { promptTokens: number; estimatedUsd: number };
      }>;
      mutation: {
        takeId: string;
        withRefs: { verdict: string; score: number | null; identity_match: number };
        withoutRefs: { verdict: string; score: number | null; identity_match: number };
      };
    };

    const gate = evaluateCalibration(
      run.items.map((i) => ({
        id: i.id,
        expected: i.expected,
        verdict: i.verdict,
        score: i.score,
        qcMethod: i.qcMethod,
      })),
    );

    expect(gate.passed).toBe(true);
    expect(gate.matrix.falseKept).toBe(0);
    expect(gate.matrix.keptRejected).toBeLessThanOrEqual(1);
    // Corpus coverage after the 2026-12-21 ground-truth relabel: the legacy
    // "kept" labels came from the pre-v2 constant formula and were relabelled
    // after visual review (17 of 18 false positives). 23 known-bad takes,
    // 1 visually verified positive control, 2 staging plates.
    expect(run.items.filter((i) => i.kind === 'take' && i.expected === 'not_kept').length).toBeGreaterThanOrEqual(4);
    expect(run.items.filter((i) => i.kind === 'take' && i.expected === 'kept').length).toBeGreaterThanOrEqual(1);
    expect(run.items.filter((i) => i.kind === 'staging_plate').length).toBeGreaterThanOrEqual(2);

    // Every VLM-judged item carries all 11 dimensions traceable to its frames.
    const vlmItems = run.items.filter((i) => i.qcMethod === 'signal+vlm');
    expect(vlmItems.length).toBeGreaterThan(0);
    for (const item of vlmItems) {
      expect(item.dimensions, `${item.id} missing dimensions`).toBeDefined();
      for (const d of QC_DIMENSIONS) {
        expect(typeof item.dimensions?.[d], `${item.id}.${d}`).toBe('number');
      }
      expect(item.vlm?.promptTokens ?? 0).toBeGreaterThan(0);
    }

    // Live mutation proof: same take, refs dropped -> identity judgement moves.
    // Direction is not asserted: this take is known-bad, so WITH the sheet the
    // judge can see the mismatch (low) and without it has nothing to compare
    // against. The meaningful claims are that the judgement changes and that a
    // known-bad take never gets a passing identity score against its sheet.
    expect(run.mutation.withRefs.identity_match).not.toBe(run.mutation.withoutRefs.identity_match);
    expect(run.mutation.withRefs.identity_match).toBeLessThan(5);
    expect(run.mutation.withRefs.verdict).toBe('rejected');
  });
});
