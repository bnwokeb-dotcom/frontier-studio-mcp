// src/qa/critic.ts — Honest Signal Gate + Structured VLM Critic v2.
//
// Phase 0 contract (2026-12-21):
// - The signal gate measures what FFmpeg actually measures (black, freeze,
//   flat, flicker, exposure, decode). It NEVER returns `kept` and never emits
//   a pseudo quality score. Clean signals without a VLM verdict → `needs_review`.
// - Only a VLM judgement (structured JSON schema, 11 dimensions, reference
//   images + keyframes + motion strip) can return `kept` or `rejected`.
// - Fail-closed: VLM errors / malformed output → `needs_review` (never `kept`).
// - `qcMethod` records which gates produced the verdict: 'signal' | 'signal+vlm'.
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { callGeminiJson, estimateGeminiCostUsd, type GeminiVertexAuth } from './gemini.js';

const execFile = promisify(execFileCb);

export const QC_DIMENSIONS = [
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

export type CriticDimension = (typeof QC_DIMENSIONS)[number];
export type CriticDimensions = Record<CriticDimension, number>;

/**
 * The judge classifies each dimension; the code derives the 0–10 score
 * deterministically. Free-form LLM 0–10 numbers compressed to ~7.2 even on
 * clean takes (measured live on the Snow Wyrm corpus, 2026-12-21), so the
 * model is never asked for numbers.
 */
export const QC_DIMENSION_STATUSES = ['pass', 'minor', 'fail', 'absent', 'na'] as const;
export type QcDimensionStatus = (typeof QC_DIMENSION_STATUSES)[number];
export const QC_STATUS_SCORE: Record<QcDimensionStatus, number> = {
  pass: 10,
  na: 9,
  minor: 7,
  fail: 3,
  absent: 0.5,
};

export type QcVerdict = 'kept' | 'rejected' | 'needs_review';
export type QcMethod = 'signal' | 'signal+vlm';

/** Default multimodal critic model. Override per call (`criticModel`) or via QC_VLM_MODEL. */
export const DEFAULT_QC_VLM_MODEL = 'gemini-3.8-flash';

export interface CriticAuditRequest {
  mp4Path: string;
  shotId: string;
  expectedAction: string;
  referenceSheetPath?: string;
  /** Additional character sheets when the shot holds more than one character. */
  referenceSheetPaths?: string[];
  referencePlatePath?: string;
  stagedPlatePath?: string;
  successorPlatePath?: string;
  dialogueLines?: string[];
  durationS: number;
  criticApiKey?: string;
  /**
   * Vertex AI fallback (ADC OAuth token). Used when no API key is set, or when
   * the API-key path fails with an auth/quota status (401/402/403/404/429).
   */
  criticVertex?: CriticVertexAuth;
  criticModel?: string;
  threshold?: number; // defaults to 8.5
}

export type CriticVertexAuth = GeminiVertexAuth;

/** Honest measurements from the FFmpeg signal gate — no quality-score semantics. */
export interface SignalMetrics {
  blackRatio: number;
  freezeRatio: number;
  lumaRangeAvg: number;
  lumaInnerRangeAvg: number;
  meanLuma: number;
  lumaMotionAvg: number;
  maxLumaJump: number;
  lumaSamples: number;
}

export interface CriticVlmUsage {
  model: string;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  estimatedUsd: number;
}

export interface CriticAuditResult {
  score: number | null; // 0.0–10.0 from the VLM only; null when no VLM verdict exists
  verdict: QcVerdict;
  qcMethod: QcMethod;
  reasons: string[];
  metrics: SignalMetrics;
  dimensions?: CriticDimensions;
  sampleFramePaths: string[];
  remediation?: string;
  vlm?: CriticVlmUsage;
}

export interface MediaProbeResult {
  exists: boolean;
  fileBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  fps: number;
  durationS: number;
  nbFrames: number;
  videoCodec?: string;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  error?: string;
}

interface SignalDiagnostics {
  blackRatio: number;
  freezeRatio: number;
  yRangeAvg: number;
  yInnerRangeAvg: number;
  meanYAvg: number;
  maxYAvgJump: number;
  meanYdif: number;
  maxYdif: number;
  spikeCount: number;
  frameMotionCount: number;
}

interface ExtractedFrame {
  path: string;
  timeS: number;
}

interface ExtractedFrames {
  keyFrames: ExtractedFrame[];
  stripFrames: ExtractedFrame[];
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function emptySignalMetrics(): SignalMetrics {
  return {
    blackRatio: 0,
    freezeRatio: 0,
    lumaRangeAvg: 0,
    lumaInnerRangeAvg: 0,
    meanLuma: 0,
    lumaMotionAvg: 0,
    maxLumaJump: 0,
    lumaSamples: 0,
  };
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 0;
  if (raw.includes('/')) {
    const [numStr, denStr] = raw.split('/');
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(3));
    }
    return 0;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(3)) : 0;
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 64) || 'clip';
}

/**
 * Probes an MP4/WAV media file via ffprobe to verify container, streams, dimensions, fps, and duration.
 */
export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  let fileBytes = 0;
  try {
    const st = await stat(filePath);
    if (!st.isFile() || st.size === 0) {
      return {
        exists: false,
        fileBytes: 0,
        hasVideo: false,
        hasAudio: false,
        width: 0,
        height: 0,
        fps: 0,
        durationS: 0,
        nbFrames: 0,
        error: 'missing_or_empty_file',
      };
    }
    fileBytes = st.size;
  } catch {
    return {
      exists: false,
      fileBytes: 0,
      hasVideo: false,
      hasAudio: false,
      width: 0,
      height: 0,
      fps: 0,
      durationS: 0,
      nbFrames: 0,
      error: 'missing_or_empty_file',
    };
  }

  try {
    const { stdout } = await execFile('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    const parsed = JSON.parse(stdout || '{}') as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        avg_frame_rate?: string;
        duration?: string;
        nb_frames?: string;
        sample_rate?: string;
        channels?: number;
      }>;
      format?: { duration?: string };
    };

    const streams = parsed.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    const width = Number(videoStream?.width ?? 0);
    const height = Number(videoStream?.height ?? 0);
    const fps = parseFrameRate(videoStream?.avg_frame_rate) || parseFrameRate(videoStream?.r_frame_rate);
    const rawDuration = [videoStream?.duration, audioStream?.duration, parsed.format?.duration]
      .map((v) => Number(v))
      .find((n) => Number.isFinite(n) && n > 0) ?? 0;
    const durationS = Number(rawDuration.toFixed(3));
    const rawNbFrames = Number(videoStream?.nb_frames ?? 0);
    const nbFrames = Number.isFinite(rawNbFrames) && rawNbFrames > 0 ? rawNbFrames : 0;
    const rawSampleRate = Number(audioStream?.sample_rate ?? 0);
    const audioSampleRate = Number.isFinite(rawSampleRate) && rawSampleRate > 0 ? rawSampleRate : undefined;
    const rawChannels = Number(audioStream?.channels ?? 0);
    const audioChannels = Number.isFinite(rawChannels) && rawChannels > 0 ? rawChannels : undefined;

    return {
      exists: true,
      fileBytes,
      hasVideo: Boolean(videoStream && width > 0 && height > 0),
      hasAudio: Boolean(audioStream),
      width,
      height,
      fps,
      durationS,
      nbFrames,
      videoCodec: videoStream?.codec_name,
      audioCodec: audioStream?.codec_name,
      audioSampleRate,
      audioChannels,
    };
  } catch {
    return {
      exists: true,
      fileBytes,
      hasVideo: false,
      hasAudio: false,
      width: 0,
      height: 0,
      fps: 0,
      durationS: 0,
      nbFrames: 0,
      error: 'ffprobe_decode_error',
    };
  }
}

async function extractSingleFrame(
  mp4Path: string,
  dest: string,
  timeS: number,
  fromEnd = false,
): Promise<ExtractedFrame | undefined> {
  try {
    // Frames are scaled to <= 768 px long edge before they reach the VLM —
    // enough detail for identity/hands, bounded token cost per audit.
    const scale = "scale='min(768,iw)':'min(768,ih)':force_original_aspect_ratio=decrease";
    const args = fromEnd
      ? ['-y', '-sseof', '-0.1', '-i', mp4Path, '-frames:v', '1', '-vf', scale, '-q:v', '3', dest]
      : ['-y', '-ss', Math.max(0, timeS).toFixed(3), '-i', mp4Path, '-frames:v', '1', '-vf', scale, '-q:v', '3', dest];
    await execFile('ffmpeg', args);
    const st = await stat(dest);
    return st.size > 0 ? { path: dest, timeS: Number(Math.max(0, timeS).toFixed(3)) } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extracts 5 keyframes (2%, 25%, 50%, 75%, 98%) plus a 3-frame consecutive
 * strip around 45% for temporal/anatomical checks. 8 frames total.
 */
async function extractAuditFrames(mp4Path: string, outDir: string, durationS: number): Promise<ExtractedFrames> {
  await mkdir(outDir, { recursive: true });
  const safeDur = Math.max(durationS, 0.1);
  const keySpecs = [
    { name: 'frame_02.jpg', frac: 0.02 },
    { name: 'frame_25.jpg', frac: 0.25 },
    { name: 'frame_50.jpg', frac: 0.50 },
    { name: 'frame_75.jpg', frac: 0.75 },
    { name: 'frame_98.jpg', frac: 0.98 },
  ];
  const stripBase = Math.min(safeDur * 0.45, Math.max(0, safeDur - 0.12));
  const stripStep = 1 / 24; // consecutive-ish at 24 fps

  const keyResults = await Promise.all(
    keySpecs.map((k) => {
      if (k.frac === 0.98) {
        // true last frame: seek from EOF (exact -ss near duration can land past the final frame)
        return extractSingleFrame(mp4Path, join(outDir, k.name), safeDur, true);
      }
      return extractSingleFrame(mp4Path, join(outDir, k.name), safeDur * k.frac);
    }),
  );
  const stripResults = await Promise.all(
    [0, 1, 2].map((i) =>
      extractSingleFrame(mp4Path, join(outDir, `strip_${i + 1}.jpg`), stripBase + i * stripStep),
    ),
  );

  return {
    keyFrames: keyResults.filter((f): f is ExtractedFrame => f !== undefined),
    stripFrames: stripResults.filter((f): f is ExtractedFrame => f !== undefined),
  };
}

function parseSignalNumbers(stderr: string, key: string): number[] {
  const re = new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.eE+-]+)`, 'g');
  const values: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(stderr)) !== null) {
    const num = Number(match[1]);
    if (Number.isFinite(num)) values.push(num);
  }
  return values;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((sum, v) => sum + v, 0) / arr.length;
}

/**
 * Runs FFmpeg blackdetect, freezedetect, and signalstats across all frames of an MP4.
 */
async function analyzeVideoSignals(mp4Path: string, durationS: number): Promise<SignalDiagnostics> {
  const freezeMinD = Math.min(0.4, Math.max(0.15, durationS * 0.4)).toFixed(2);
  const vf = `blackdetect=d=0.1:pic_th=0.98,freezedetect=n=-60dB:d=${freezeMinD},signalstats,metadata=print`;

  let stderr = '';
  try {
    const res = await execFile('ffmpeg', ['-i', mp4Path, '-vf', vf, '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 });
    stderr = res.stderr || '';
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    stderr = e.stderr || e.message || '';
  }

  // Parse blackdetect intervals
  let totalBlackS = 0;
  const blackDurRe = /black_duration:\s*([0-9.]+)/g;
  let bm: RegExpExecArray | null;
  while ((bm = blackDurRe.exec(stderr)) !== null) {
    totalBlackS += Number(bm[1]) || 0;
  }
  if (totalBlackS === 0) {
    const blackStartMatch = stderr.match(/black_start:\s*([0-9.]+)/);
    if (blackStartMatch) {
      totalBlackS = Math.max(0, durationS - Number(blackStartMatch[1]));
    }
  }

  // Parse freezedetect durations (or open freeze_start running to EOF)
  let totalFreezeS = 0;
  const freezeDurRe = /lavfi\.freezedetect\.freeze_duration:\s*([0-9.]+)|freeze_duration:\s*([0-9.]+)/g;
  let fm: RegExpExecArray | null;
  while ((fm = freezeDurRe.exec(stderr)) !== null) {
    totalFreezeS += Number(fm[1] ?? fm[2]) || 0;
  }
  const freezeStartMatches = [...stderr.matchAll(/freeze_start:\s*([0-9.]+)/g)];
  if (freezeStartMatches.length > 0 && totalFreezeS === 0) {
    const firstFreezeStart = Number(freezeStartMatches[0][1]) || 0;
    totalFreezeS = Math.max(0, durationS - firstFreezeStart);
  }

  const yMins = parseSignalNumbers(stderr, 'YMIN');
  const yMaxs = parseSignalNumbers(stderr, 'YMAX');
  const yLows = parseSignalNumbers(stderr, 'YLOW');
  const yHighs = parseSignalNumbers(stderr, 'YHIGH');
  const yAvgs = parseSignalNumbers(stderr, 'YAVG');
  const yDifs = parseSignalNumbers(stderr, 'YDIF');

  const yRanges = yMaxs.map((maxVal, i) => Math.max(0, maxVal - (yMins[i] ?? maxVal)));
  const yInnerRanges = yHighs.map((hi, i) => Math.max(0, hi - (yLows[i] ?? hi)));
  const yDifsAfterFirst = yDifs.length > 1 ? yDifs.slice(1) : yDifs;

  let maxYAvgJump = 0;
  let spikeCount = 0;
  const sampleCount = Math.max(yAvgs.length, yDifs.length);
  for (let i = 1; i < sampleCount; i++) {
    const jump = i < yAvgs.length ? Math.abs(yAvgs[i] - yAvgs[i - 1]) : 0;
    const ydif = i < yDifs.length ? yDifs[i] : 0;
    maxYAvgJump = Math.max(maxYAvgJump, jump);
    if (jump > 35 || ydif > 35) spikeCount += 1;
  }

  const safeDur = Math.max(durationS, 0.1);
  return {
    blackRatio: clamp(totalBlackS / safeDur, 0, 1),
    freezeRatio: clamp(totalFreezeS / safeDur, 0, 1),
    yRangeAvg: mean(yRanges),
    yInnerRangeAvg: mean(yInnerRanges),
    meanYAvg: mean(yAvgs),
    maxYAvgJump,
    meanYdif: mean(yDifsAfterFirst),
    maxYdif: yDifsAfterFirst.length > 0 ? Math.max(...yDifsAfterFirst) : 0,
    spikeCount,
    frameMotionCount: yDifsAfterFirst.length,
  };
}

function toSignalMetrics(diag: SignalDiagnostics): SignalMetrics {
  return {
    blackRatio: round4(diag.blackRatio),
    freezeRatio: round4(diag.freezeRatio),
    lumaRangeAvg: round1(diag.yRangeAvg),
    lumaInnerRangeAvg: round1(diag.yInnerRangeAvg),
    meanLuma: round1(diag.meanYAvg),
    lumaMotionAvg: round2(diag.meanYdif),
    maxLumaJump: round1(diag.maxYAvgJump),
    lumaSamples: diag.frameMotionCount,
  };
}

/**
 * Deterministic technical defect detector. Returns defect tags only — never a score.
 */
function detectSignalDefects(diag: SignalDiagnostics): string[] {
  const reasons: string[] = [];
  const isFlatFrame = diag.yRangeAvg < 12 || (diag.yInnerRangeAvg < 4 && diag.yRangeAvg < 20);
  const hasBlackFrames = diag.blackRatio > 0.05 || (diag.meanYAvg < 20 && diag.yRangeAvg < 20);
  const isFrozen = diag.freezeRatio >= 0.4 || (diag.frameMotionCount > 0 && diag.meanYdif < 0.02);
  const hasFlickerSpike = diag.spikeCount >= 3 || diag.meanYdif > 35;
  const isOverexposed = !hasBlackFrames && diag.meanYAvg > 242;
  const hasExcessiveMotion = diag.meanYdif > 35 || (diag.maxYdif > 45 && diag.spikeCount >= 3);

  if (isFlatFrame) reasons.push('uniform_blank_frames');
  if (hasBlackFrames) reasons.push('black_frames_detected');
  if (isFrozen) reasons.push('frozen_video_detected');
  if (hasFlickerSpike) reasons.push('flicker_spike_detected');
  if (isOverexposed) reasons.push('overexposed_or_washed_frames');
  if (hasExcessiveMotion && !reasons.includes('flicker_spike_detected')) reasons.push('excessive_motion_flicker');
  return reasons;
}

const DIMENSION_STATUS_SCHEMA = { type: 'STRING', enum: [...QC_DIMENSION_STATUSES] } as const;

const VLM_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    ...Object.fromEntries(QC_DIMENSIONS.map((d) => [d, DIMENSION_STATUS_SCHEMA])),
    reasons: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: [...QC_DIMENSIONS, 'reasons'],
} as const;

const DIMENSION_GUIDE: Array<[CriticDimension, string]> = [
  ['subject_present', 'Is the named subject actually in frame (not an empty set or wrong subject)?'],
  ['identity_match', 'Do faces, bodies and silhouette match the reference character sheet?'],
  ['wardrobe_match', 'Do costume, colors, materials and carried props match the sheet and action?'],
  ['hands_anomaly', 'Are hands/limbs anatomically clean (extra fingers, fused hands, melting limbs score low)?'],
  ['invented_props', 'Are objects consistent with the plate/action (no hallucinated modern or wrong props)?'],
  ['framing_match', 'Does the shot size/angle match the camera framing intent?'],
  ['screen_direction', 'Is the subject staged on the correct side and looking the correct way?'],
  ['action_match', 'Does the take perform the stated action beat?'],
  ['lighting_match', 'Is the lighting motivated and faithful to the plate/lighting setup (chiaroscuro, time of day)?'],
  ['motion_naturalness', 'Is the motion grounded and temporally coherent across the consecutive strip (no warp/morph)?'],
  ['end_state_match', 'Does the final frame end in a state compatible with the successor shot start plate?'],
];

function imageMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

type VlmPart = { text?: string; inlineData?: { mimeType: string; data: string } };

async function pushReference(parts: VlmPart[], filePath: string | undefined, label: string): Promise<void> {
  if (!filePath) return;
  try {
    const data = await readFile(filePath);
    parts.push({ text: label });
    parts.push({ inlineData: { mimeType: imageMime(filePath), data: data.toString('base64') } });
  } catch {
    // missing reference is simply absent — the VLM judges without it
  }
}

function parseVlmDimensions(rawText: string): {
  dimensions: CriticDimensions;
  reasons: string[];
  defectCount: number;
} {
  const clean = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(clean) as Record<string, unknown>;
  } catch {
    throw new Error('VLM response was not valid JSON');
  }
  const dimensions = {} as CriticDimensions;
  const missing: string[] = [];
  let defectCount = 0;
  for (const dim of QC_DIMENSIONS) {
    const v = parsed[dim];
    if (typeof v !== 'string' || !(QC_DIMENSION_STATUSES as readonly string[]).includes(v)) {
      missing.push(dim);
      continue;
    }
    const status = v as QcDimensionStatus;
    dimensions[dim] = QC_STATUS_SCORE[status];
    if (status !== 'pass' && status !== 'na') defectCount += 1;
  }
  if (missing.length > 0) {
    throw new Error(`VLM response missing or invalid dimensions: ${missing.join(', ')}`);
  }
  const rawReasons = Array.isArray(parsed.reasons) ? parsed.reasons : [];
  const reasons = rawReasons
    .filter((r): r is string => typeof r === 'string')
    .map((r) => r.trim())
    .filter((r) => r.length > 0)
    .slice(0, 20);
  return { dimensions, reasons, defectCount };
}

/**
 * Online VLM Critic evaluation — structured JSON schema, 11 dimensions,
 * reference images, 5 keyframes + 3-frame motion strip.
 */
async function evaluateWithVLM(
  frames: ExtractedFrames,
  metrics: SignalMetrics,
  req: CriticAuditRequest,
  threshold: number,
): Promise<CriticAuditResult> {
  const model = req.criticModel?.trim() || process.env.QC_VLM_MODEL?.trim() || DEFAULT_QC_VLM_MODEL;
  const parts: VlmPart[] = [];

  const sheetPaths = [req.referenceSheetPath, ...(req.referenceSheetPaths ?? [])]
    .filter((p): p is string => Boolean(p))
    .filter((p, i, arr) => arr.indexOf(p) === i);
  for (let i = 0; i < sheetPaths.length; i++) {
    const label =
      sheetPaths.length > 1
        ? `REFERENCE CHARACTER 3-PANEL SHEET ${i + 1} (Ground Truth Identity & Wardrobe):`
        : 'REFERENCE CHARACTER 3-PANEL SHEET (Ground Truth Identity & Wardrobe):';
    await pushReference(parts, sheetPaths[i], label);
  }
  await pushReference(parts, req.referencePlatePath, 'REFERENCE LOCATION / STAGING KEYFRAME PLATE (Ground Truth Environment & Lighting):');
  await pushReference(parts, req.stagedPlatePath, 'STAGED COMPOSITE PLATE (Ground Truth Blocking & Framing):');
  await pushReference(parts, req.successorPlatePath, 'SUCCESSOR SHOT START PLATE (Ground Truth End State):');

  const dialogueBlock =
    req.dialogueLines && req.dialogueLines.length > 0
      ? `Dialogue lines in this shot (judge lip/performance where visible): ${req.dialogueLines.map((l) => `"${l}"`).join(' | ')}\n`
      : '';

  const guide = DIMENSION_GUIDE.map(([key, desc], i) => `${i + 1}. ${key}: ${desc}`).join('\n');

  parts.push({
    text: `You are the Lead Quality Critic on an A-list feature film set.
Judge the rendered take below against its references. Do not describe the frames — classify them.
Shot: "${req.shotId}"
Expected Scene Action: "${req.expectedAction}"
${dialogueBlock}
For each of the 11 dimensions choose exactly one status: pass, minor, fail, absent or na.
- pass: matches the reference/action cleanly — no visible defect in this dimension.
- minor: a small visible deviation a viewer would notice on close inspection.
- fail: a clear failure in this dimension (wrong subject/prop/identity, missed action beat, broken motion).
- absent: the dimension's evidence is missing or unusable (blank frame, wrong subject, frozen motion).
- na: the dimension is genuinely not applicable to this framing (e.g. hands_anomaly in a creature-eye macro with no limbs in frame; wardrobe_match when no costume is visible).

SCORING SCALE (derived from the status; do not output numbers):
pass=10, na=9, minor=7, fail=3, absent=0.5.
A take is KEPT only if every dimension is pass or na. Any minor, fail or absent status rejects the take, regardless of the mean.

Dimensions:
${guide}

Rules:
- Classify each dimension independently from the evidence for that dimension in the frames — do not copy one status across dimensions.
- Choose pass when you cannot point to a concrete visible defect in the frames for that dimension. Do not invent defects, and do not lower a dimension for something that is not visible.
- Use na only when the dimension does not apply to this framing; never use na to dodge a visible defect.
- Judge the take against THIS shot's action and references, not against generic film beauty.
- If the first frame is empty and the subject only appears later, tag subject_pop_in or late_entry and mark subject_present fail.
- If the frame is blank, a solid color card, or the wrong subject, subject_present MUST be absent.
- Identity/wardrobe must be judged against the reference character sheet when provided, not generic plausibility.
- hands_anomaly is pass when hands/limbs are anatomically clean; use fail for extra, fused or melting digits.
- motion_naturalness must be judged across the CONSECUTIVE MOTION STRIP (temporal coherence).
- end_state_match is judged against the successor start plate when provided; otherwise against action closure.
- reasons: concise snake_case defect tags, one per dimension whose status is minor, fail or absent; empty array ONLY when every dimension is pass or na.

Return JSON matching the provided schema.`,
  });

  for (let i = 0; i < frames.keyFrames.length; i++) {
    const frame = frames.keyFrames[i];
    try {
      const buf = await readFile(frame.path);
      parts.push({ text: `RENDERED SHOT KEYFRAME ${i + 1} (t=${frame.timeS.toFixed(2)}s):` });
      parts.push({ inlineData: { mimeType: imageMime(frame.path), data: buf.toString('base64') } });
    } catch {
      // unreadable frame — skip
    }
  }
  for (let i = 0; i < frames.stripFrames.length; i++) {
    const frame = frames.stripFrames[i];
    try {
      const buf = await readFile(frame.path);
      parts.push({ text: `CONSECUTIVE MOTION STRIP FRAME ${i + 1} (t=${frame.timeS.toFixed(2)}s):` });
      parts.push({ inlineData: { mimeType: imageMime(frame.path), data: buf.toString('base64') } });
    } catch {
      // unreadable frame — skip
    }
  }

  // One transport for every Gemini call: API key first (header), Vertex ADC
  // fallback on auth/quota statuses, JSON output.
  const { text: rawText, usage } = await callGeminiJson({
    auth: {
      ...(req.criticApiKey ? { apiKey: req.criticApiKey } : {}),
      ...(req.criticVertex ? { vertex: req.criticVertex } : {}),
    },
    model,
    parts,
    schema: VLM_RESPONSE_SCHEMA,
    label: 'VLM critic',
  });
  const { dimensions, reasons, defectCount } = parseVlmDimensions(rawText);

  // A named defect rejects. Live calibration (2026-12-21) showed the judge
  // naming defects as "minor" while the 10s elsewhere dragged the mean past
  // the threshold; 3 known-bad takes came back kept. `kept` therefore needs
  // every dimension pass or na, not a high mean.
  const dimValues = QC_DIMENSIONS.map((d) => dimensions[d]);
  const overallScore = round1(mean(dimValues));
  const verdict: QcVerdict = defectCount === 0 && overallScore >= threshold ? 'kept' : 'rejected';
  if (defectCount > 0 && reasons.length === 0) reasons.push('dimension_not_pass');

  const promptTokens = usage.promptTokens;
  const candidateTokens = usage.candidateTokens;
  const totalTokens = usage.totalTokens;
  const estimatedUsd = estimateGeminiCostUsd(promptTokens, candidateTokens);

  const sampleFramePaths = [...frames.keyFrames, ...frames.stripFrames].map((f) => f.path);

  return {
    score: overallScore,
    verdict,
    qcMethod: 'signal+vlm',
    reasons,
    metrics,
    dimensions,
    sampleFramePaths,
    remediation:
      verdict === 'rejected'
        ? 'VLM flagged visual defects; address the failing dimensions, perturb the seed by +1 and re-render'
        : undefined,
    vlm: { model, promptTokens, candidateTokens, totalTokens, estimatedUsd },
  };
}

/**
 * Executes the honest signal gate, then (when a critic key is present and the
 * signal gate is clean) the structured VLM critic. Signal-only never returns kept.
 */
export async function auditTake(req: CriticAuditRequest): Promise<CriticAuditResult> {
  const threshold = req.threshold ?? 8.5;
  const probe = await probeMedia(req.mp4Path);

  if (!probe.exists || !probe.hasVideo || probe.durationS <= 0.05) {
    return {
      score: null,
      verdict: 'rejected',
      qcMethod: 'signal',
      reasons: ['failed_frame_extraction', probe.error ?? (!probe.hasVideo ? 'no_valid_video_stream' : 'zero_duration')],
      metrics: emptySignalMetrics(),
      sampleFramePaths: [],
      remediation: 'verify mp4 integrity and re-render with valid h264 video stream',
    };
  }

  if (probe.width < 64 || probe.height < 64) {
    return {
      score: null,
      verdict: 'rejected',
      qcMethod: 'signal',
      reasons: ['malformed_resolution'],
      metrics: emptySignalMetrics(),
      sampleFramePaths: [],
      remediation: 'render at valid video resolution (>= 64x64)',
    };
  }

  if (probe.nbFrames > 0 && probe.nbFrames < 2) {
    return {
      score: null,
      verdict: 'rejected',
      qcMethod: 'signal',
      reasons: ['insufficient_frame_count'],
      metrics: emptySignalMetrics(),
      sampleFramePaths: [],
      remediation: 're-render take with full motion frame sequence',
    };
  }

  const clipName = sanitizeSegment(basename(req.mp4Path, extname(req.mp4Path)));
  const auditDir = join(dirname(req.mp4Path), 'audit', `${clipName}_${sanitizeSegment(req.shotId)}`);
  const [frames, diag] = await Promise.all([
    extractAuditFrames(req.mp4Path, auditDir, probe.durationS),
    analyzeVideoSignals(req.mp4Path, probe.durationS),
  ]);

  if (frames.keyFrames.length === 0) {
    return {
      score: null,
      verdict: 'rejected',
      qcMethod: 'signal',
      reasons: ['failed_frame_extraction', 'ffmpeg_decode_error'],
      metrics: toSignalMetrics(diag),
      sampleFramePaths: [],
      remediation: 'verify mp4 integrity and re-render with valid codec',
    };
  }

  const metrics = toSignalMetrics(diag);
  const sampleFramePaths = [...frames.keyFrames, ...frames.stripFrames].map((f) => f.path);
  const defects = detectSignalDefects(diag);

  // Deterministic technical defects reject immediately — no VLM needed.
  if (defects.length > 0) {
    return {
      score: null,
      verdict: 'rejected',
      qcMethod: 'signal',
      reasons: defects,
      metrics,
      sampleFramePaths,
      remediation: 'technical signal defect (black/freeze/flat/flicker/exposure); re-render with valid motion and exposure',
    };
  }

  // No VLM credentials: signal-only audit can only defer to human/VLM review.
  if (!req.criticApiKey && !req.criticVertex) {
    return {
      score: null,
      verdict: 'needs_review',
      qcMethod: 'signal',
      reasons: [],
      metrics,
      sampleFramePaths,
      remediation:
        'signal gate clean but no VLM judgement was run — set GEMINI_API_KEY or pass criticApiKey/criticVertex to obtain a kept/rejected verdict',
    };
  }

  try {
    return await evaluateWithVLM(frames, metrics, req, threshold);
  } catch (err) {
    const message = (err as Error).message;
    return {
      score: null,
      verdict: 'needs_review',
      qcMethod: 'signal+vlm',
      reasons: ['vlm_audit_failed'],
      metrics,
      sampleFramePaths,
      remediation: `VLM audit failed (${message}); verify GEMINI_API_KEY/network connectivity and re-run auditTake`,
    };
  }
}
