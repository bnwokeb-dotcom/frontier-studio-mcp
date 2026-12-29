// test/qa/critic.test.ts — Unit tests for the honest signal gate + VLM critic v2.
//
// Phase 0 contract: the signal gate never yields `kept`. A signal-only audit
// returns `needs_review` with score null and honest signal metrics (no pseudo
// identity/kinematics scores). Only a VLM judgement can yield `kept`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { auditTake, DEFAULT_QC_VLM_MODEL, QC_DIMENSIONS } from '../../src/qa/critic.js';

const execFile = promisify(execFileCb);

const DIMENSIONS = [
  'subject_present',
  'identity_match',
  'wardrobe_match',
  'hands_anomaly',
  'invented_props',
  'framing_match',
  'screen_direction',
  'action_match',
  'lighting_match',
  'motion_naturalness',
  'end_state_match',
] as const;

type VlmStatus = 'pass' | 'minor' | 'fail' | 'absent' | 'na';

function vlmStatuses(status: VlmStatus, overrides: Record<string, VlmStatus> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of DIMENSIONS) out[d] = status;
  return { ...out, ...overrides };
}

function vlmResponseText(dims: Record<string, string>, reasons: string[] = []): string {
  return JSON.stringify({ ...dims, reasons });
}

function vlmEnvelope(text: string, usage = { promptTokenCount: 1000, candidatesTokenCount: 200, totalTokenCount: 1200 }) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: usage,
    }),
    { status: 200 },
  );
}

describe('VLM Critic Gate (honest signal gate + critic v2)', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-critic-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('returns rejected when mp4 path does not exist', async () => {
    const res = await auditTake({
      mp4Path: join(root, 'non_existent_file.mp4'),
      shotId: 'shot_test_01',
      expectedAction: 'Corvus hammers glowing iron',
      durationS: 5,
    });

    expect(res.verdict).toBe('rejected');
    expect(res.score).toBeNull();
    expect(res.qcMethod).toBe('signal');
    expect(res.reasons).toContain('failed_frame_extraction');
  });

  it('rejects a corrupt non-video file with failed_frame_extraction', async () => {
    const badPath = join(root, 'corrupt.mp4');
    await writeFile(badPath, 'not a real mp4 stream');

    const res = await auditTake({
      mp4Path: badPath,
      shotId: 'shot_corrupt',
      expectedAction: 'Mara opens the iron gate',
      durationS: 2,
    });

    expect(res.verdict).toBe('rejected');
    expect(res.score).toBeNull();
    expect(res.qcMethod).toBe('signal');
    expect(res.reasons).toContain('failed_frame_extraction');
  });

  it('rejects a pure solid-black MP4 via blackdetect and signalstats', async () => {
    const blackPath = join(root, 'black.mp4');
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=black:size=640x360:rate=24:duration=1.5',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      blackPath,
    ]);

    const res = await auditTake({
      mp4Path: blackPath,
      shotId: 'shot_black',
      expectedAction: 'Torch illuminates the stone chamber',
      durationS: 1.5,
    });

    expect(res.verdict).toBe('rejected');
    expect(res.qcMethod).toBe('signal');
    expect(res.reasons.some((r) => r.includes('black') || r.includes('uniform'))).toBe(true);
  });

  it('rejects a static/frozen MP4 with zero inter-frame motion', async () => {
    const frozenPath = join(root, 'frozen.mp4');
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'smptebars=size=640x360:rate=24:duration=1.5',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      frozenPath,
    ]);

    const res = await auditTake({
      mp4Path: frozenPath,
      shotId: 'shot_frozen',
      expectedAction: 'Hero walks swiftly across the courtyard',
      durationS: 1.5,
    });

    expect(res.verdict).toBe('rejected');
    expect(res.reasons).toContain('frozen_video_detected');
  });

  it('rejects a strobe/flicker MP4 with extreme frame-to-frame luminance spikes', async () => {
    const whiteClip = join(root, 'white.mp4');
    const blackClip = join(root, 'black_seg.mp4');
    const listFile = join(root, 'strobe.txt');
    const strobePath = join(root, 'strobe.mp4');

    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=white:size=320x180:rate=24:duration=0.25',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', whiteClip,
    ]);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=black:size=320x180:rate=24:duration=0.25',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blackClip,
    ]);
    await writeFile(
      listFile,
      [
        `file '${whiteClip.replace(/\\/g, '/')}'`,
        `file '${blackClip.replace(/\\/g, '/')}'`,
        `file '${whiteClip.replace(/\\/g, '/')}'`,
        `file '${blackClip.replace(/\\/g, '/')}'`,
        `file '${whiteClip.replace(/\\/g, '/')}'`,
        `file '${blackClip.replace(/\\/g, '/')}'`,
      ].join('\n'),
      'utf8',
    );
    await execFile('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', strobePath]);

    const res = await auditTake({
      mp4Path: strobePath,
      shotId: 'shot_strobe',
      expectedAction: 'Steady candlelight portrait',
      durationS: 1.5,
    });

    expect(res.verdict).toBe('rejected');
  });

  it('does not falsely flag 1-2 clean editorial hard cuts as flicker_spike_detected', async () => {
    const segA = join(root, 'seg_a.mp4');
    const segB = join(root, 'seg_b.mp4');
    const listFile = join(root, 'multishot.txt');
    const multiPath = join(root, 'multishot.mp4');

    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=0.6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', segA,
    ]);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=0x1e2832:size=320x180:rate=24:duration=0.6',
      '-vf', 'drawbox=x=10:y=10:w=80:h=60:color=0xd8c8a0:t=fill',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', segB,
    ]);
    await writeFile(
      listFile,
      [
        `file '${segA.replace(/\\/g, '/')}'`,
        `file '${segB.replace(/\\/g, '/')}'`,
        `file '${segA.replace(/\\/g, '/')}'`,
      ].join('\n'),
      'utf8',
    );
    await execFile('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', multiPath]);

    const res = await auditTake({
      mp4Path: multiPath,
      shotId: 'shot_multishot_cuts',
      expectedAction: 'Three-shot multishot sequence with two clean straight cuts',
      durationS: 1.8,
    });

    expect(res.reasons).not.toContain('flicker_spike_detected');
    expect(res.verdict).toBe('needs_review');
  });

  it('signal-only gate NEVER returns kept: clean moving clip → needs_review with score null', async () => {
    const movingPath = join(root, 'moving.mp4');
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc=size=640x360:rate=24:duration=1.5',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      movingPath,
    ]);

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_moving',
      expectedAction: 'Dynamic moving test pattern',
      durationS: 1.5,
    });

    expect(res.verdict).toBe('needs_review');
    expect(res.verdict).not.toBe('kept');
    expect(res.qcMethod).toBe('signal');
    expect(res.score).toBeNull();
    expect(res.dimensions).toBeUndefined();
    expect(res.reasons).toEqual([]);
    expect(res.sampleFramePaths).toHaveLength(8);
    expect(res.remediation).toMatch(/VLM/i);
  });

  it('reports honest signal metrics only — no pseudo identity/kinematics score fields', async () => {
    const movingPath = join(root, 'metrics.mp4');
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      movingPath,
    ]);

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_metrics',
      expectedAction: 'Dynamic moving test pattern',
      durationS: 1.2,
    });

    expect(Object.keys(res.metrics).sort()).toEqual(
      [
        'blackRatio',
        'freezeRatio',
        'lumaInnerRangeAvg',
        'lumaMotionAvg',
        'lumaRangeAvg',
        'lumaSamples',
        'maxLumaJump',
        'meanLuma',
      ].sort(),
    );
    const legacy = res.metrics as unknown as Record<string, unknown>;
    expect(legacy.identityScore).toBeUndefined();
    expect(legacy.kinematicsScore).toBeUndefined();
    expect(legacy.temporalStabilityScore).toBeUndefined();
    expect(legacy.lightingComplianceScore).toBeUndefined();
    expect(res.metrics.lumaMotionAvg).toBeGreaterThan(0);
    expect(res.metrics.lumaSamples).toBeGreaterThan(0);
  });

  it('rejects a video with malformed sub-64px resolution', async () => {
    const tinyPath = join(root, 'tiny.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=32x32:rate=24:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tinyPath,
    ]);

    const res = await auditTake({
      mp4Path: tinyPath,
      shotId: 'shot_tiny',
      expectedAction: 'Establishing skyline shot',
      durationS: 1,
    });

    expect(res.verdict).toBe('rejected');
    expect(res.reasons).toContain('malformed_resolution');
  });

  it('dispatches structured VLM inspection with all references, dialogue and frames when criticApiKey is set', async () => {
    const movingPath = join(root, 'vlm_moving.mp4');
    const sheetPath = join(root, 'sheet.png');
    const platePath = join(root, 'plate.png');
    const stagedPath = join(root, 'staged.png');
    const successorPath = join(root, 'successor.png');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);
    await writeFile(sheetPath, Buffer.from('fake-sheet-png'));
    await writeFile(platePath, Buffer.from('fake-plate-png'));
    await writeFile(stagedPath, Buffer.from('fake-staged-png'));
    await writeFile(successorPath, Buffer.from('fake-successor-png'));

    let capturedUrl = '';
    let capturedBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      capturedUrl = String(url);
      capturedBody = String(init?.body ?? '');
      return vlmEnvelope(
        vlmResponseText(
          vlmStatuses('pass', { identity_match: 'minor', wardrobe_match: 'fail' }),
          ['wardrobe_drift_vs_sheet'],
        ),
      );
    });

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm',
      expectedAction: 'Hero walks through alley',
      referenceSheetPath: sheetPath,
      referencePlatePath: platePath,
      stagedPlatePath: stagedPath,
      successorPlatePath: successorPath,
      dialogueLines: ['Show me the boy.'],
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    expect(capturedUrl).toContain(`/models/${DEFAULT_QC_VLM_MODEL}:generateContent`);
    expect(capturedBody).toContain('REFERENCE CHARACTER 3-PANEL SHEET');
    expect(capturedBody).toContain('REFERENCE LOCATION / STAGING KEYFRAME PLATE');
    expect(capturedBody).toContain('STAGED COMPOSITE PLATE');
    expect(capturedBody).toContain('SUCCESSOR SHOT START PLATE');
    expect(capturedBody).toContain('Show me the boy.');
    expect(capturedBody).toContain('responseMimeType');
    expect(capturedBody).toContain('responseSchema');
    expect(capturedBody).toContain('SCORING SCALE');
    expect(capturedBody).toContain('Classify each dimension independently');
    expect(capturedBody).toContain('do not copy one status across dimensions');
    expect(capturedBody).toContain('pass=10, na=9, minor=7, fail=3, absent=0.5');
    expect(capturedBody).toContain('one per dimension whose status is minor, fail or absent');
    expect(capturedBody).toContain('KEPT only if every dimension is pass or na');
    expect(capturedBody).toContain('"enum"');
    const body = JSON.parse(capturedBody) as { generationConfig?: { responseMimeType?: string; responseSchema?: { required?: string[] } } };
    expect(body.generationConfig?.responseMimeType).toBe('application/json');
    for (const dim of DIMENSIONS) {
      expect(body.generationConfig?.responseSchema?.required).toContain(dim);
    }

    expect(res.qcMethod).toBe('signal+vlm');
    // 9 pass (10) + 1 minor (7) + 1 fail (3) = 100/11 = 9.1 mean; the named
    // fail rejects regardless of the mean.
    expect(res.score).toBe(9.1);
    expect(res.verdict).toBe('rejected');
    expect(res.reasons).toContain('wardrobe_drift_vs_sheet');
    expect(res.dimensions).toBeDefined();
    expect(res.dimensions?.identity_match).toBe(7);
    expect(res.dimensions?.wardrobe_match).toBe(3);
    expect(Object.keys(res.dimensions ?? {}).sort()).toEqual([...DIMENSIONS].sort());
    expect(res.vlm?.model).toBe(DEFAULT_QC_VLM_MODEL);
    expect(res.vlm?.promptTokens).toBe(1000);
    expect(res.vlm?.estimatedUsd).toBeGreaterThan(0);
  });

  it('falls back to Vertex ADC auth when the API-key path is quota-exhausted (HTTP 402)', async () => {
    const movingPath = join(root, 'vlm_vertex_fallback.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    const calls: Array<{ url: string; auth?: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: u, auth: headers.authorization });
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({ error: { code: 402, status: 'RESOURCE_EXHAUSTED' } }), { status: 402 });
      }
      return vlmEnvelope(vlmResponseText(vlmStatuses('pass'), []));
    });

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_vertex',
      expectedAction: 'Hero walks through alley',
      durationS: 1.2,
      criticApiKey: 'spent-key',
      criticVertex: { accessToken: 'adc-token', projectId: 'toolzhub-studio' },
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain('generativelanguage.googleapis.com');
    expect(calls[1].url).toContain(
      `/projects/toolzhub-studio/locations/global/publishers/google/models/${DEFAULT_QC_VLM_MODEL}:generateContent`,
    );
    expect(calls[1].auth).toBe('Bearer adc-token');
    expect(res.qcMethod).toBe('signal+vlm');
    expect(res.verdict).toBe('kept');
    expect(res.score).toBe(10);
  });

  it('uses Vertex ADC auth directly when no API key is present', async () => {
    const movingPath = join(root, 'vlm_vertex_only.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    const calls: Array<{ url: string; auth?: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(url), auth: headers.authorization });
      return vlmEnvelope(vlmResponseText(vlmStatuses('pass'), []));
    });

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_vertex_only',
      expectedAction: 'Hero walks through alley',
      durationS: 1.2,
      criticVertex: { accessToken: 'adc-token', projectId: 'toolzhub-studio', location: 'us-central1' },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain(
      'https://us-central1-aiplatform.googleapis.com/v1/projects/toolzhub-studio/locations/us-central1/publishers/google/models/',
    );
    expect(calls[0].auth).toBe('Bearer adc-token');
    expect(res.verdict).toBe('kept');
    expect(res.qcMethod).toBe('signal+vlm');
  });

  it('fails closed when the API-key path is exhausted and no Vertex fallback is available', async () => {
    const movingPath = join(root, 'vlm_402_no_fallback.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ error: { code: 402 } }), { status: 402 }),
    );

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_402',
      expectedAction: 'Hero turns toward camera',
      durationS: 1.2,
      criticApiKey: 'spent-key',
    });

    expect(res.verdict).toBe('needs_review');
    expect(res.reasons).toContain('vlm_audit_failed');
    expect(res.remediation).toContain('HTTP 402');
  });

  it('VLM kept verdict is the only path to kept — all pass/na, no named defect', async () => {
    const movingPath = join(root, 'vlm_kept.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      vlmEnvelope(vlmResponseText(vlmStatuses('pass', { wardrobe_match: 'na' }), [])),
    );

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_kept',
      expectedAction: 'Hero walks through alley',
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    // 10 pass (10) + 1 na (9) = 109/11 = 9.9 -> kept (na is not a defect).
    expect(res.qcMethod).toBe('signal+vlm');
    expect(res.verdict).toBe('kept');
    expect(res.score).toBe(9.9);
    expect(res.dimensions?.wardrobe_match).toBe(9);
    expect(res.reasons).toEqual([]);
  });

  it('rejects a single named minor defect even when the mean clears the threshold', async () => {
    // Live calibration finding (2026-12-21): the judge named defects in reasons
    // while scoring them "minor"; the mean of 10s diluted the defect and three
    // known-bad takes came back kept. A named defect now rejects.
    const movingPath = join(root, 'vlm_minor.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      vlmEnvelope(vlmResponseText(vlmStatuses('pass', { identity_match: 'minor' }), ['identity_drift'])),
    );

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_minor',
      expectedAction: 'Hero walks through alley',
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    // 10 pass (10) + 1 minor (7) = 107/11 = 9.7 mean, rejected on the named defect.
    expect(res.score).toBe(9.7);
    expect(res.verdict).toBe('rejected');
    expect(res.dimensions?.identity_match).toBe(7);
    expect(res.reasons).toContain('identity_drift');
  });

  it('rejects when the mean clears the threshold but one dimension hits the floor (absent)', async () => {
    const movingPath = join(root, 'vlm_floor.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      vlmEnvelope(vlmResponseText(vlmStatuses('pass', { subject_present: 'absent' }), ['subject_missing'])),
    );

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_floor',
      expectedAction: 'Hero walks through alley',
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    // 10 pass (10) + 1 absent (0.5) = 100.5/11 = 9.1 mean, floored by the absent dimension.
    expect(res.score).toBe(9.1);
    expect(res.verdict).toBe('rejected');
    expect(res.dimensions?.subject_present).toBe(0.5);
    expect(res.reasons).toContain('subject_missing');
  });

  it('fails closed (needs_review, never kept) when criticApiKey is set and VLM API request fails', async () => {
    const movingPath = join(root, 'vlm_fail_closed.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('Internal Server Error', { status: 500 });
    });

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_fail',
      expectedAction: 'Hero turns toward camera',
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    expect(res.verdict).toBe('needs_review');
    expect(res.score).toBeNull();
    expect(res.qcMethod).toBe('signal+vlm');
    expect(res.reasons).toContain('vlm_audit_failed');
    expect(res.remediation).toContain('VLM audit failed');
  });

  it('fails closed (needs_review) when VLM returns malformed dimensions', async () => {
    const movingPath = join(root, 'vlm_malformed.mp4');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingPath,
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      vlmEnvelope(JSON.stringify({ identity_match: 9, overall_score: 9, verdict: 'kept' })),
    );

    const res = await auditTake({
      mp4Path: movingPath,
      shotId: 'shot_vlm_malformed',
      expectedAction: 'Hero turns toward camera',
      durationS: 1.2,
      criticApiKey: 'test-vlm-key',
    });

    expect(res.verdict).toBe('needs_review');
    expect(res.reasons).toContain('vlm_audit_failed');
    expect(res.score).toBeNull();
  });

  it('does not falsely reject high-contrast low-key chiaroscuro night footage (meanYAvg < 20, high yRangeAvg)', async () => {
    const chiaroscuroPath = join(root, 'chiaroscuro.mp4');
    // Dark night canvas with a moving 70x70 silver spotlight (>2% pixels so blackdetect does not fire, meanYAvg < 20, wide contrast)
    await execFile('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:size=640x360:rate=24:duration=1.2',
      '-f', 'lavfi', '-i', 'color=c=#989898:size=70x70:rate=24:duration=1.2',
      '-filter_complex', "[0:v][1:v]overlay=x='mod(t*220,540)':y=140[v]",
      '-map', '[v]',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      chiaroscuroPath,
    ]);

    const res = await auditTake({
      mp4Path: chiaroscuroPath,
      shotId: 'shot_chiaroscuro',
      expectedAction: 'Moonlit beacon sweeps across dark alley',
      durationS: 1.2,
    });

    expect(res.reasons).not.toContain('black_frames_detected');
    expect(res.verdict).toBe('needs_review');
    expect(res.verdict).not.toBe('rejected');
  });

  it('exports the 11-dimension vocabulary', () => {
    expect([...QC_DIMENSIONS].sort()).toEqual([...DIMENSIONS].sort());
  });
});
