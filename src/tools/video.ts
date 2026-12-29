// src/tools/video.ts — the video-lane tools (M3): async H3 renders, gated.
//
// Binding order for render_shot (the flagship): validate args → resolve film
// (explicit or active, verified) → shot exists → action present (pre-v2
// refusal) → lane-specific whole seconds (omni 3–15, H3 4–15) → keyframe plate
// (staging before spend) → voice refs resolve (character-only) → geo (sequence
// lock, else the location asset's geo_block.md, else omitted) → composeH3Prompt
// (PURE; the 8000-char law fires here) → STUDIO_LIVE gate → the money law
// (runBilledVideoSubmit in billed.ts: estimate → ensureBudget → submit →
// recordSpend RESERVE → ledger(estimated) → jobs.json — SUBMIT ONLY; the
// result, the reconcile and the failure refund are the lifecycle tools' law).
// Every refusal precedes any fetch by construction.
//
// The ladder from the action rung down lives in ONE place — submitShotRender —
// shared verbatim by repair_shot (M3 Task 4): both tools submit through the
// same rungs, the same composer, the same gate and the same money law; a
// second hand copy is forbidden by the M2 review ruling.
//
// The lifecycle pair closes the async loop under the reserve/reconcile/refund
// money model (billed.ts header): job_status polls lane.status, updates the
// jobs.json entry in place (error_verbatim on failed entries only) and
// RELEASES the reserve when the job dies (failed/cancelled/expired — only
// completed jobs bill, spec §12.1; the negative ledger line note 'refund' is
// the record, idempotent by ledger scan); job_download gates on completed,
// downloads the mp4, and RECONCILES the accrual (actual usage.cost vs the net
// reservation — the delta line is the record, the append-only ledger cannot
// edit the original).
//
// Characters never enter the prompt as references — the plate is the identity
// carrier (frames XOR references; input_references reserved for M3.5 vfx).
// What rides verbatim: action, voice.md descriptors, dialogue lines, the geo
// block, sfx. The shot's own stored geoBlock is deliberately NOT a prompt
// source — the SEQUENCE lock outranks it (the store refuses mismatched copies
// at write time; the prompt takes the lock itself).
//
// NOT WIRED (disclosed): repair_shot's v1 modes avoid POST /v1/videos/edits
// entirely — that endpoint's schema is UNVERIFIED (bring-up item); both modes
// submit plain POST /v1/videos child jobs with parent_job_id lineage. Wiring
// edits requires a verified request shape first (docs or live probe).
import { z } from 'zod';
import { copyFile, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const execFileAsync = promisify(execFileCb);
import { studioPaths } from '../store/paths.js';
import type { AssetKindDir, StudioPaths } from '../store/paths.js';
import { initStudio, getActiveFilm } from '../store/studio.js';
import { filmMetaOrThrow } from '../store/film.js';
import { shotShow } from '../store/shot.js';
import { resolveShotTakes, selectedTake, takeVerdictFor, upsertTake } from '../store/takes.js';
import { withIdempotency } from '../store/idempotency.js';
import { registerArtifact } from '../store/artifacts.js';
import { assertKeyframeAnchor } from '../store/keyframes.js';
import type { ShotRecord, ShotRef } from '../store/shot.js';
import { sequenceGeo } from '../store/sequence.js';
import { findAssetKindDir } from '../store/asset.js';
import { appendLine, ensureDir, readText } from '../store/fs.js';
import { appendJob, readJobs, updateJob } from '../store/jobs.js';
import type { VideoJobEntry } from '../store/jobs.js';
import { errLaneDown, errNotFound, errValidation } from '../errors.js';
import { recordSpend } from '../budget.js';
import { auditTake, probeMedia } from '../qa/critic.js';
import { resolveCriticAuth } from '../qa/auth.js';
import { billCriticAudit } from '../qa/billing.js';
import { composeH3Prompt } from './h3prompt.js';
import type { H3DialogueLine } from './h3prompt.js';
import { VultrLane } from '../lanes/vultr.js';
import { VertexVideoLane } from '../lanes/vertex_video.js';
import { OmniVideoLane } from '../lanes/omni_video.js';
import { compileRenderPrompt } from '../prompt/render_compile.js';
import { buildReferenceSet } from '../lanes/reference_set.js';
import { H3_REAL_LENGTHS } from '../lanes/video.js';
import type { VideoArtifact, VideoJobStatus, VideoLane, VideoQuality } from '../lanes/video.js';
import { guard, out } from './registry.js';
import { runBilledVideoSubmit } from './billed.js';
import { liveLaneConfig, readRefImage } from './image.js';

/** Per-sequence consistency seed (best-practice guide: same seed across a
 *  character's scenes). Deterministic FNV-1a over film+sequence. */
function sequenceSeed(filmId: string, sequence: string): number {
  let h = 2166136261;
  for (const ch of `${filmId}/${sequence}`) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2147483647;
}

export async function resolveVideoLane(studioRoot: string, laneName: 'vultr' | 'vertex' | 'omni' = 'vultr'): Promise<VideoLane> {
  const cfg = liveLaneConfig(studioRoot);
  if (laneName === 'vertex') {
    return VertexVideoLane.fromConfig(cfg);
  }
  if (laneName === 'omni') {
    return OmniVideoLane.fromConfig(cfg);
  }
  return VultrLane.fromConfig(cfg);
}

// Composer layout version stamped on every jobs.json entry — the lifecycle
// tools (Task 4) and any future composer revision disambiguate through it.
export const H3_PROMPT_VERSION = 'h3-v1';

// The keyframe plate probe — the findAssetKindDir pattern (ENOENT-tolerant
// readFile over candidate paths). The shot's refs carry explicit roles (the
// store verifies role↔dir on every write), so this walks location/style refs
// in refs order and returns the FIRST asset whose dir holds plate.png — refs
// order is the shot's own determinism. undefined → no plate anywhere → the
// ladder refuses (staging before spend).
async function findPlate(
  paths: StudioPaths,
  filmId: string,
  refs: ShotRef[],
): Promise<{ assetId: string; data: Buffer } | undefined> {
  for (const ref of refs) {
    if (ref.role !== 'location' && ref.role !== 'style') continue;
    const kindDir: AssetKindDir = ref.role === 'location' ? 'locations' : 'styles';
    try {
      const data = await readFile(`${paths.assetDir(filmId, kindDir, ref.assetId)}/plate.png`);
      return { assetId: ref.assetId, data };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  return undefined;
}

/**
 * Reference-to-video: load the character sheet.png / location plate.png for
 * every shot ref (identity conditioning — Omni reference images). Enforces the
 * official reference-set law (max 6 images, 3 per character, 2 characters)
 * via buildReferenceSet before any bytes are read.
 */
export async function loadReferenceImages(
  paths: StudioPaths,
  filmId: string,
  refs: ShotRef[],
): Promise<{ data: Buffer; mimeType: string }[]> {
  const KIND_DIR: Record<string, AssetKindDir> = {
    character: 'characters', location: 'locations', prop: 'props', style: 'styles', size_ref: 'props',
  };
  const candidates: Array<{ assetId: string; role: 'character' | 'location' | 'prop' | 'style'; path: string }> = [];
  for (const ref of refs) {
    const role = ref.role === 'size_ref' ? 'prop' : ref.role;
    const kindDir = KIND_DIR[ref.role] ?? 'props';
    const file = ref.role === 'character' ? 'sheet.png' : 'plate.png';
    candidates.push({
      assetId: ref.assetId,
      role,
      path: `${paths.assetDir(filmId, kindDir, ref.assetId)}/${file}`,
    });
  }
  // legality law first (throws VALIDATION on >6 / >3 per character / >2 characters)
  buildReferenceSet(candidates);
  const images: { data: Buffer; mimeType: string }[] = [];
  for (const c of candidates) {
    try {
      images.push({ data: await readFile(c.path), mimeType: 'image/png' });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  if (images.length === 0) {
    throw errValidation(
      'reference_images requested but no sheet.png/plate.png found for the shot refs',
      'build the character sheets (character_sheet_build) and location plate (keyframe_build) first',
    );
  }
  return images;
}

async function firstExistingFile(candidates: string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    try {
      const st = await stat(candidate);
      if (st.isFile()) return candidate;
    } catch {
      // ignore missing reference candidates
    }
  }
  return undefined;
}

async function allExistingFiles(candidates: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const candidate of candidates) {
    try {
      const st = await stat(candidate);
      if (st.isFile() && !found.includes(candidate)) found.push(candidate);
    } catch {
      // ignore missing reference candidates
    }
  }
  return found;
}

export async function resolveShotAuditRefs(
  paths: StudioPaths,
  filmId: string,
  refs: ShotRef[],
  shotId?: string,
): Promise<{
  referenceSheetPath?: string;
  referenceSheetPaths?: string[];
  referencePlatePath?: string;
  stagedPlatePath?: string;
  successorPlatePath?: string;
}> {
  const sheetCandidates: string[] = [];
  const plateCandidates: string[] = [];

  const kinds = await Promise.all(refs.map((r) => findAssetKindDir(paths, filmId, r.assetId)));
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i];
    const kindDir =
      kinds[i] ??
      (ref.role === 'character'
        ? 'characters'
        : ref.role === 'location'
          ? 'locations'
          : ref.role === 'style'
            ? 'styles'
            : undefined);
    if (kindDir === 'characters') {
      sheetCandidates.push(`${paths.assetDir(filmId, kindDir, ref.assetId)}/sheet.png`);
    } else if (kindDir === 'locations' || kindDir === 'styles') {
      plateCandidates.push(`${paths.assetDir(filmId, kindDir, ref.assetId)}/plate.png`);
    }
  }

  const [referenceSheetPath, referenceSheetPaths, referencePlatePath] = await Promise.all([
    firstExistingFile(sheetCandidates),
    allExistingFiles(sheetCandidates),
    firstExistingFile(plateCandidates),
  ]);

  // Staged composite + successor start plate: the critic's blocking/end-state
  // ground truth. Best-effort — missing staging simply means the VLM judges
  // without those references.
  const refsDir = `${paths.filmDir(filmId)}/refs`;
  const tailOf = (id: string) => id.split('-').pop() ?? id;
  const stagedPlatePath = shotId
    ? await firstExistingFile([`${refsDir}/${tailOf(shotId)}_staged.png`, `${refsDir}/${shotId}_staged.png`])
    : undefined;

  let successorPlatePath: string | undefined;
  if (shotId) {
    try {
      const files = (await readdir(paths.shotsDir(filmId))).filter((f) => f.endsWith('.json')).sort();
      const idx = files.indexOf(`${shotId}.json`);
      const succId =
        idx >= 0 && idx + 1 < files.length ? files[idx + 1].replace(/\.json$/, '') : undefined;
      // same sequence only — the next shot in a different sequence is not a continuation
      if (succId && succId.split('-')[0] === shotId.split('-')[0]) {
        successorPlatePath = await firstExistingFile([
          `${refsDir}/${tailOf(succId)}_staged.png`,
          `${refsDir}/${succId}_staged.png`,
        ]);
        if (!successorPlatePath) {
          const succShot = await shotShow(paths, filmId, succId).catch(() => undefined);
          if (succShot) {
            const succCandidates: string[] = [];
            const succKinds = await Promise.all(
              succShot.refs.map((r) => findAssetKindDir(paths, filmId, r.assetId)),
            );
            for (let i = 0; i < succShot.refs.length; i += 1) {
              const ref = succShot.refs[i];
              const kindDir =
                succKinds[i] ??
                (ref.role === 'location' ? 'locations' : ref.role === 'style' ? 'styles' : undefined);
              if (kindDir === 'locations' || kindDir === 'styles') {
                succCandidates.push(`${paths.assetDir(filmId, kindDir, ref.assetId)}/plate.png`);
              }
            }
            successorPlatePath = await firstExistingFile(succCandidates);
          }
        }
      }
    } catch {
      // successor context is best-effort; an unreadable shots dir never blocks QC
    }
  }

  return {
    referenceSheetPath,
    ...(referenceSheetPaths.length > 0 ? { referenceSheetPaths } : {}),
    referencePlatePath,
    stagedPlatePath,
    successorPlatePath,
  };
}

// VLM audit spend: billCriticAudit (src/qa/billing.ts) keeps the tool path and
// the harness path on one ledger line shape.
// Hours until the provider drops the content (expires_at), rounded to 0.1h.
// null when the payload sent no (parseable) expires_at — the tools then simply
// have no retention facts and stay silent about them.
function hoursUntil(expiresAt: string | undefined): number | null {
  if (!expiresAt) return null;
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return null;
  return Math.round(((ms - Date.now()) / 3_600_000) * 10) / 10;
}

// Kills float noise before the ledger records it (1.02 − 0.918 is
// 0.1020000000000002 in IEEE 754); 0.0001 USD precision keeps every real delta.
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

// The async handle: job_id must exist in the film's jobs.json — the file
// render_shot / repair_shot wrote at submit. Unknown id → NOT_FOUND naming
// the fix; this is the resolve rung, strictly before any fetch.
export async function jobEntryOrThrow(paths: StudioPaths, filmId: string, jobId: string): Promise<VideoJobEntry> {
  const jobs = await readJobs(paths, filmId);
  const entry = jobs.find((j) => j.job_id === jobId);
  if (!entry) {
    throw errNotFound(
      `no such job "${jobId}" in film "${filmId}" (jobs.json)`,
      'check render_shot output — job_status/job_download poll those handles',
    );
  }
  return entry;
}

// The reconciliation facts for one job, read off the append-only ledger:
// - estimate: the FIRST submit line for this job_id carrying `estimated: true`
//   (the flag — not the tool name — is the submit-line marker, so repair_shot
//   children reconcile exactly like render_shot parents). The submit RESERVED
//   this amount onto spentUsd (billed.ts money model).
// - reconciled: a prior `note: 'reconcile'` line means the delta already
//   accrued (crash-window recovery: a retry after a failed artifact write must
//   never double the accrual).
// - refunded: a prior `note: 'refund'` line means the reserve was already
//   released (a second dead-status poll must not refund again).
// No ledger / no submit line → estimate 0: nothing was reserved, nothing
// refunds, and the reconcile accrues the FULL actual — the money tooling
// never under-accrues on a missing record.
async function ledgerFactsForJob(
  paths: StudioPaths,
  filmId: string,
  jobId: string,
): Promise<{ estimate: number; reconciled: boolean; refunded: boolean }> {
  let raw: string;
  try {
    raw = await readFile(paths.ledgerPath(filmId), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return { estimate: 0, reconciled: false, refunded: false };
    }
    throw e;
  }
  let estimate: number | undefined;
  let reconciled = false;
  let refunded = false;
  for (const [i, l] of raw.split('\n').entries()) {
    if (l.trim() === '') continue;
    let line: unknown;
    try {
      line = JSON.parse(l);
    } catch {
      // Loud, like jobs.json: a corrupted money record must never be skipped
      // silently — the reconcile reads every line between here and the truth.
      throw errValidation(
        `ledger line ${i + 1} is not valid JSON`,
        'the ledger is append-only — check what wrote to it by hand',
      );
    }
    if (line == null || typeof line !== 'object') continue;
    const rec = line as Record<string, unknown>;
    if (rec.job_id !== jobId) continue;
    if (rec.note === 'reconcile') reconciled = true;
    if (rec.note === 'refund') refunded = true;
    if (rec.estimated === true) {
      if (typeof rec.cost_usd !== 'number' || Number.isNaN(rec.cost_usd)) {
        throw errValidation(
          `the estimate line for job "${jobId}" has no numeric cost_usd`,
          'the ledger is the money truth — check what wrote to it by hand',
        );
      }
      estimate ??= rec.cost_usd; // first submit line wins (submit order)
    }
  }
  return { estimate: estimate ?? 0, reconciled, refunded };
}

/**
 * Releases the reserved estimate onto the film (negative spend) and records an
 * idempotent 'refund' line in ledger.jsonl when a video job dies (failed/cancelled/expired).
 */
export async function refundDeadJob(
  paths: StudioPaths,
  filmId: string,
  jobId: string,
  toolName = 'job_status',
  laneName = 'vultr',
): Promise<string | undefined> {
  const { estimate, reconciled, refunded } = await ledgerFactsForJob(paths, filmId, jobId);
  if (!reconciled && !refunded && estimate > 0.001) {
    await recordSpend(paths, filmId, -estimate);
    await appendLine(paths.ledgerPath(filmId), JSON.stringify({
      ts: new Date().toISOString(),
      tool: toolName,
      lane: laneName,
      film_id: filmId,
      cost_usd: -estimate,
      verdict: 'pending',
      job_id: jobId,
      note: 'refund',
    }));
    return 'estimate refunded (only completed jobs bill)';
  }
  return undefined;
}

/**
 * Settles the provider charge (actualCostUsd - net reservation) onto film.json
 * and writes an idempotent 'reconcile' delta line to ledger.jsonl before saving media.
 */
export async function reconcileJobDownload(
  paths: StudioPaths,
  filmId: string,
  jobId: string,
  actualCostUsd: number,
  toolName = 'job_download',
  laneName = 'vultr',
): Promise<void> {
  const { estimate, reconciled, refunded } = await ledgerFactsForJob(paths, filmId, jobId);
  const net = refunded ? 0 : estimate;
  const delta = round4(actualCostUsd - net);
  if (!reconciled && Math.abs(delta) > 0.001) {
    await recordSpend(paths, filmId, delta);
    await appendLine(paths.ledgerPath(filmId), JSON.stringify({
      ts: new Date().toISOString(),
      tool: toolName,
      lane: laneName,
      film_id: filmId,
      cost_usd: delta,
      verdict: 'pending',
      job_id: jobId,
      note: 'reconcile',
    }));
  }
}

// The render ladder, rungs action → submit, ONE copy shared by render_shot and
// repair_shot. Every refusal here precedes any fetch by construction (the
// callers resolve film/shot/lineage args first). firstFrame: the caller's
// override (repair extend — the agent's parent final-frame) or the keyframe
// plate (staging before spend). The tool name and optional parent lineage ride
// into the ledger line and the jobs.json entry via runBilledVideoSubmit.
export async function submitShotRender(opts: {
  studioRoot: string;
  paths: StudioPaths;
  filmId: string;
  shot: ShotRecord;
  quality: VideoQuality;
  firstFrame?: { data: Buffer; mimeType: string }; // repair extend OR staged plate override
  lastFrame?: { data: Buffer; mimeType: string }; // first+last bridge (Vertex lane)
  referenceVideos?: Array<{ data: Buffer; mimeType: string }>; // Blender previz conditioning (omni)
  referenceImages?: Array<{ data: Buffer; mimeType: string }>; // identity refs (omni reference-to-video)
  strictStaging?: boolean;
  laneName?: 'vultr' | 'vertex' | 'omni';
  tool: string; // ledger tool name: 'render_shot' | 'repair_shot'
  parentJobId?: string; // repair lineage
  chainFromShotId?: string;
  aspectRatio?: string;
  /** Optional shared lane instance (render_batch reuses one token/connection
   *  across submits, polls and downloads instead of refreshing ADC per call). */
  lane?: VideoLane;
}): Promise<{ jobId: string; estimateUsd: number; durationS: number; realLengthS: number }> {
  const { studioRoot, paths, filmId, shot, quality, tool } = opts;
  // Default lane truth: Vultr MiniMax H3 when VULTR_INFERENCE_API_KEY is set;
  // otherwise the ADC-only Omni lane (GOOGLE_APPLICATION_CREDENTIALS +
  // GCP_PROJECT_ID) — no Vultr key required for production renders.
  const laneName = opts.laneName ?? (liveLaneConfig(studioRoot).vultrApiKey ? 'vultr' : 'omni');

  // 1. the picture beat (schema v2; legacy pre-v2 records are refused, never
  //    guessed at — the H3 [Shot N] block renders it verbatim)
  if (!shot.action?.trim()) {
    throw errValidation(
      `shot "${shot.id}" has no action (pre-v2 record)`,
      'shot_update the action — the H3 prompt needs the picture beat',
    );
  }

  // 2. duration: lane-specific whole-second law — Omni serves 3–15s, the H3
  //    lane 4–15 (the store keeps 1–30 — multi-lane reality; whole-second
  //    because Omni's whole-second law and the H3 real-length table are
  //    integer-keyed — real_length_s must never be undefined)
  if (!Number.isInteger(shot.durationS)) {
    throw errValidation(
      `duration_s must be a whole number of seconds (got ${shot.durationS})`,
      laneName === 'omni'
        ? 'omni renders whole-second blocks — use a whole 3–15s duration'
        : 'H3 renders whole-second blocks — use a whole 4–15s duration',
    );
  }
  const minDurationS = laneName === 'omni' ? 3 : 4;
  if (shot.durationS < minDurationS || shot.durationS > 15) {
    throw errValidation(
      laneName === 'omni'
        ? `shot "${shot.id}" is ${shot.durationS}s — omni lane renders 3–15s`
        : `shot "${shot.id}" is ${shot.durationS}s — H3 lane renders 4–15s`,
      'split the beat or adjust the shot',
    );
  }

  // 3. the identity carrier: the caller's firstFrame (repair extend),
  //    or auto-chain from parent shot's tail frame, else the keyframe plate.
  //    Reference-to-video mode (referenceImages) is frames-XOR-references:
  //    no first/last frame is resolved — the reference images carry identity.
  let firstFrame = opts.referenceImages ? undefined : opts.firstFrame;
  // True when a real keyframe was supplied (explicit first_frame_path / repair
  // extend) or chained from a parent tail — NOT when we fall back to the raw
  // location plate. Only a real keyframe earns motion-only I2V anatomy.
  let firstFrameIsSource = Boolean(firstFrame);
  const chainId = opts.chainFromShotId || shot.chainFromShotId;
  if (!firstFrame && (chainId || shot.continuity === 'continuous')) {
    let resolvedParentId = chainId;
    if (!resolvedParentId) {
      try {
        const { readdir } = await import('node:fs/promises');
        const files = (await readdir(paths.shotsDir(filmId))).filter((f) => f.endsWith('.json')).sort();
        const idx = files.indexOf(`${shot.id}.json`);
        if (idx > 0) resolvedParentId = files[idx - 1].replace(/\.json$/, '');
      } catch {}
    }
    if (resolvedParentId) {
      try {
        const parentShot = await shotShow(paths, filmId, resolvedParentId);
        const parentJobs = await readJobs(paths, filmId).catch(() => []);
        const parentJobId: string | undefined = selectedTake(resolveShotTakes(parentShot, parentJobs))?.jobId;
        if (parentJobId) {
          const parentDir = `${paths.filmDir(filmId)}/renders/${parentJobId}`;
          const tailPath = `${parentDir}/tail_frame.png`;
          const mp4Path = `${parentDir}/shot.mp4`;
          try {
            const tailData = await readFile(tailPath);
            firstFrame = { data: tailData, mimeType: 'image/png' };
          } catch {
            try {
              await execFileAsync('ffmpeg', ['-y', '-sseof', '-0.1', '-i', mp4Path, '-frames:v', '1', '-q:v', '2', tailPath]);
              const tailData = await readFile(tailPath);
              firstFrame = { data: tailData, mimeType: 'image/png' };
            } catch {}
          }
        }
      } catch {}
    }
  }
  if (firstFrame) firstFrameIsSource = true; // explicit or chain tail

  if (!firstFrame && !opts.referenceImages) {
    if (opts.strictStaging && (shot.refs ?? []).some((r) => r.role === 'character')) {
      throw errValidation(
        `shot "${shot.id}" references character assets without a staged composite first_frame_path or tail_frame chain (strict_staging refused raw empty location plate.png)`,
        'stage characters onto the location via staging_build (or storyboard_build) and pass first_frame_path, or link chain_from_shot_id',
      );
    }
    const plate = await findPlate(paths, filmId, shot.refs);
    if (!plate) {
      throw errValidation(
        `shot "${shot.id}" has no keyframe plate`,
        'keyframe_build the location first (staging before spend)',
      );
    }
    firstFrame = { data: plate.data, mimeType: 'image/png' }; // plate.png is png by name law
  }

  if (opts.lastFrame && laneName !== 'vertex' && laneName !== 'omni') {
    throw errValidation(
      'last_frame_path requires a multi-frame video lane (vultr minimax-h3 accepts firstFrame only)',
      'pass lane: "vertex" or "omni" for first+last frame bridging, or omit last_frame_path on vultr',
    );
  }

  // 4. dialogue voices: every spoken line needs a registered CHARACTER —
  //    voice.md is the descriptor, verbatim; the line rides verbatim.
  //    Unknown ref → NOT_FOUND pre-fetch; a non-character ref names its kind.
  const dialogue: H3DialogueLine[] = [];
  for (const [i, d] of (shot.audioBlock.dialogue ?? []).entries()) {
    if (!d.voiceRef?.trim()) {
      throw errValidation(
        `dialogue line S${i + 1} has no voice_ref`,
        'shot_update audio_block with a voice_ref — every spoken line needs a registered voice',
      );
    }
    const kindDir = await findAssetKindDir(paths, filmId, d.voiceRef);
    if (kindDir !== 'characters') {
      throw errNotFound(
        kindDir
          ? `voice_ref "${d.voiceRef}" is a ${kindDir} asset — dialogue needs a character voice`
          : `voice_ref "${d.voiceRef}" is not a registered character`,
        'register the character (asset_register stores voice.md), or fix audio_block (shot_update)',
      );
    }
    const voice = await readText(`${paths.assetDir(filmId, 'characters', d.voiceRef)}/voice.md`);
    dialogue.push({ voiceRef: d.voiceRef, voiceDescriptor: voice, line: d.line });
  }

  // 5. prompt geo: the SEQUENCE lock is the law; only an unlocked sequence
  //    falls back to the location asset's geo_block.md advisory copy;
  //    neither → the Setting line is omitted entirely (composeH3Prompt).
  let geoBlock = await sequenceGeo(paths, filmId, shot.sequence);
  if (geoBlock === undefined) {
    const loc = shot.refs.find((r) => r.role === 'location');
    if (loc) {
      try {
        geoBlock = await readFile(
          `${paths.assetDir(filmId, 'locations', loc.assetId)}/geo_block.md`,
          'utf8',
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
  }

  // 6. compose (PURE; the 8000-char cap surfaces here as VALIDATION — before
  //    the gate, the quote and any fetch). Omni lane uses the anatomy
  //    compiler (verbatim descriptors from refs); vultr/vertex keep H3.
  let prompt: string;
  let promptVersion = H3_PROMPT_VERSION;
  if (laneName === 'omni') {
    const KIND_DIR: Record<string, AssetKindDir> = { character: 'characters', location: 'locations', prop: 'props', style: 'styles', size_ref: 'props' };
    // A supplied/chained keyframe IS the subject/scene/style: use the
    // motion-only I2V anatomy so descriptors are not re-described and the
    // prompt leads with camera + subject animation (the frame carries
    // identity). A raw location plate fallback still needs the descriptors.
    const isI2v = firstFrameIsSource && !opts.referenceImages;
    const descriptors: string[] = [];
    if (!isI2v) {
      for (const ref of shot.refs) {
        try { descriptors.push(await readText(`${paths.assetDir(filmId, KIND_DIR[ref.role] ?? 'props', ref.assetId)}/descriptor.md`)); } catch { /* ref without descriptor file */ }
      }
    }
    prompt = compileRenderPrompt({
      action: shot.action,
      camera: shot.camera,
      cinematics: shot.cinematics,
      geoBlock,
      descriptors,
      dialogue: dialogue.map((d) => ({ speakerName: d.voiceRef ?? 'speaker', line: d.line })),
      sfx: shot.audioBlock.sfx,
      ...(isI2v
        ? { mode: 'i2v' as const, motion: { camera: shot.camera.move, subject: shot.action } }
        : { mode: descriptors.length > 0 ? ('refs' as const) : ('t2v' as const) }),
    }).prompt;
    promptVersion = 'omni-anatomy-v1';
  } else {
    prompt = composeH3Prompt({
      action: shot.action,
      camera: shot.camera,
      cinematics: shot.cinematics,
      geoBlock,
      dialogue,
      sfx: shot.audioBlock.sfx,
      durationS: shot.durationS,
      platePresents: true, // the plate/firstFrame rung above guarantees Picture 1
    });
  }

  // 7. STUDIO_LIVE gate + lane (lazily, per call) — the gate fires before
  //    the lane exists; missing credentials → AUTH here.
  const lane = opts.lane ?? await resolveVideoLane(studioRoot, laneName);
  const req = {
    prompt,
    durationS: shot.durationS,
    aspectRatio: opts.aspectRatio ?? shot.aspectRatio ?? '16:9',
    quality,
    firstFrame,
    ...(opts.lastFrame ? { lastFrame: opts.lastFrame } : {}),
    ...(opts.referenceVideos ? { referenceVideos: opts.referenceVideos } : {}),
    ...(opts.referenceImages ? { referenceImages: opts.referenceImages } : {}),
    ...(laneName === 'omni' ? { seed: sequenceSeed(filmId, shot.sequence) } : {}),
  };

  // 8. the money law, ONE copy (billed.ts): estimate → ensureBudget →
  //    submit → ledger(estimated) → jobs.json. NO result, NO recordSpend —
  //    download reconciles.
  const sub = await runBilledVideoSubmit({
    studioRoot,
    filmId,
    shotId: shot.id,
    tool,
    laneName,
    lane,
    request: req,
    promptVersion,
    ...(opts.parentJobId !== undefined ? { parentJobId: opts.parentJobId } : {}),
  });
  const realLengthS = laneName === 'omni' ? shot.durationS : (H3_REAL_LENGTHS[shot.durationS] ?? shot.durationS);
  return { jobId: sub.jobId, estimateUsd: sub.estimateUsd, durationS: shot.durationS, realLengthS };
}

// ── Shared lifecycle core (job_status / job_download / render_batch) ─────────
// Extracted so render_batch can poll and finalize jobs with ONE shared lane
// instance (one ADC token refresh per batch instead of one per poll) while the
// MCP tools keep their exact wire contracts.

export interface PollJobWire {
  job_id: string;
  status: VideoJobStatus['status'];
  progress: number;
  error_verbatim?: string;
  expires_in_hours: number | null;
}

export interface DownloadJobWire {
  job_id: string;
  status: 'completed';
  artifact_path: string;
  artifact_id: string;
  artifact_uri: string;
  artifact_sha256: string;
  artifact_metadata_uri: string;
  actual_cost_usd?: number;
  real_length_s?: number;
  width?: number;
  height?: number;
  has_audio: boolean;
  fps: number;
  resolution?: string;
  duration_s: number;
  qc_verdict: 'kept' | 'rejected' | 'needs_review';
  qc_score: number | null;
  qc_method: 'signal' | 'signal+vlm';
  qc_issues: string[];
  warning?: string;
}

function jobRefOf(entry: VideoJobEntry) {
  return {
    jobId: entry.job_id,
    ...(entry.requested_duration_s !== undefined ? { durationS: entry.requested_duration_s } : {}),
    ...(entry.quality !== undefined ? { quality: entry.quality } : {}),
  };
}

/** Poll one job with a caller-supplied lane: status → refund on dead →
 *  jobs.json in place. Returns the exact job_status wire payload plus the
 *  refund note when one fired. */
export async function pollJobWithLane(opts: {
  paths: StudioPaths;
  filmId: string;
  entry: VideoJobEntry;
  lane: VideoLane;
  toolName?: string;
}): Promise<{ wire: PollJobWire; refund_note?: string }> {
  const { paths, filmId, entry, lane } = opts;
  const st = await lane.status(jobRefOf(entry));

  // the refund law (reserve at submit → refund on failure): a dead job never
  // bills — release the reserved estimate onto the film (negative spend) and
  // record it append-only (note 'refund'). Idempotent via the ledger scan.
  let refundNote: string | undefined;
  if (st.status === 'failed' || st.status === 'cancelled' || st.status === 'expired') {
    refundNote = await refundDeadJob(paths, filmId, entry.job_id, opts.toolName ?? 'job_status', entry.lane);
  }

  // jobs.json: status in place; error_verbatim on FAILED only — a completed
  // entry must not keep a stale failure text; the refund note rides only when
  // a refund actually fired.
  const updated = await updateJob(paths, filmId, entry.job_id, (e) => {
    const next = { ...e, status: st.status };
    if (st.status === 'failed' && st.errorVerbatim !== undefined) {
      next.error_verbatim = st.errorVerbatim;
    } else {
      delete next.error_verbatim;
    }
    if (refundNote !== undefined) next.note = refundNote;
    return next;
  });

  return {
    wire: {
      job_id: updated.job_id,
      status: st.status,
      progress: st.progress,
      ...(st.errorVerbatim !== undefined ? { error_verbatim: st.errorVerbatim } : {}),
      expires_in_hours: hoursUntil(st.expiresAt),
    },
    ...(refundNote !== undefined ? { refund_note: refundNote } : {}),
  };
}

/** Full job_status body (resolves the handle + lane, then pollJobWithLane). */
export async function pollJobStatus(opts: {
  studioRoot: string;
  filmId: string;
  jobId: string;
  toolName?: string;
}): Promise<PollJobWire> {
  const paths = studioPaths(opts.studioRoot);
  const entry = await jobEntryOrThrow(paths, opts.filmId, opts.jobId);
  if (entry.lane === 'external_import') {
    throw errValidation(`job "${entry.job_id}" is an external_import and is already completed`, 'use entry.artifact_path directly');
  }
  const lane = await resolveVideoLane(
    opts.studioRoot,
    entry.lane === 'omni' ? 'omni' : entry.lane === 'vertex' ? 'vertex' : 'vultr',
  );
  const { wire } = await pollJobWithLane({
    paths,
    filmId: opts.filmId,
    entry,
    lane,
    toolName: opts.toolName ?? 'job_status',
  });
  return wire;
}

/** The post-result half of job_download: reconcile → write mp4 → probe →
 *  tail frame → QC → jobs.json completed → take → artifact registry. The lane
 *  has already returned the completed artifact (art.costUsd = actual charge). */
export async function finalizeJobDownload(opts: {
  studioRoot: string;
  paths: StudioPaths;
  filmId: string;
  entry: VideoJobEntry;
  st: VideoJobStatus;
  art: VideoArtifact;
  toolName?: string;
}): Promise<DownloadJobWire> {
  const { studioRoot, paths, filmId, entry, st, art } = opts;
  const toolName = opts.toolName ?? 'job_download';

  // 6. RECONCILE ACCRUAL (the async money law): delta = actual − NET
  //    reservation (a refunded job's estimate is back in the film's pocket,
  //    so its reconcile accrues the ACTUAL in full — the ledger per job sums
  //    to the truth: estimate − refund + reconcile = actual);
  //    |delta| > 0.001 → recordSpend(delta) + the delta line (the append-only
  //    record — the original estimate line cannot be edited). recordSpend
  //    precedes the artifact write (money truth, billed.ts law): a failed
  //    mp4 write can never lose the charged delta. A prior reconcile line
  //    (the crash window above) skips the accrual — never double it.
  await reconcileJobDownload(paths, filmId, entry.job_id, art.costUsd, toolName, entry.lane);

  // 7. the artifact: <filmDir>/renders/<job_id>/shot.mp4
  const jobDir = `${paths.filmDir(filmId)}/renders/${entry.job_id}`;
  const artifactPath = `${jobDir}/shot.mp4`;
  await ensureDir(jobDir);
  await writeFile(artifactPath, art.data);

  // 7b. post-download decode verification via ffprobe before ever marking completed
  const probe = await probeMedia(artifactPath);
  if (
    !probe.exists ||
    !probe.hasVideo ||
    probe.width <= 0 ||
    probe.height <= 0 ||
    probe.durationS <= 0.05 ||
    (probe.nbFrames > 0 && probe.nbFrames < 2)
  ) {
    await rename(artifactPath, `${jobDir}/shot.corrupt.mp4`).catch(() => {});
    await updateJob(paths, filmId, entry.job_id, (e) => {
      const next: VideoJobEntry = {
        ...e,
        status: 'failed',
        error_verbatim: 'downloaded video failed ffprobe decode validation',
        actual_cost_usd: art.costUsd,
      };
      delete next.artifact_path;
      delete next.note;
      return next;
    });
    throw errLaneDown(
      `downloaded video failed probeMedia decode validation (${probe.error ?? 'invalid video stream'})`,
      're-render with repair_shot',
    );
  }

  // Auto-extract tail frame for instant continuous chaining
  const tailFramePath = `${jobDir}/tail_frame.png`;
  try {
    await execFileAsync('ffmpeg', ['-y', '-sseof', '-0.1', '-i', artifactPath, '-frames:v', '1', '-q:v', '2', tailFramePath]);
  } catch {}

  // 7c. QC via auditTake: deterministic FFmpeg/FFprobe signal gate first,
  //     then the structured VLM critic when GEMINI_API_KEY is configured.
  const shot = await shotShow(paths, filmId, entry.shot_id).catch(() => undefined);
  const { referenceSheetPath, referenceSheetPaths, referencePlatePath, stagedPlatePath, successorPlatePath } =
    await resolveShotAuditRefs(paths, filmId, shot?.refs ?? [], shot?.id ?? entry.shot_id);
  const criticAuth = await resolveCriticAuth(studioRoot);
  const qc = await auditTake({
    mp4Path: artifactPath,
    shotId: entry.shot_id,
    expectedAction: shot?.action ?? '',
    referenceSheetPath,
    referenceSheetPaths,
    referencePlatePath,
    stagedPlatePath,
    successorPlatePath,
    dialogueLines: (shot?.audioBlock?.dialogue ?? []).map((d) => d.line),
    durationS: probe.durationS || shot?.durationS || 5,
    ...criticAuth,
  });
  await billCriticAudit(paths, filmId, entry.shot_id, entry.job_id, qc);

  const fps = probe.fps;
  const reportedWidth = probe.width > 0 ? probe.width : art.width;
  const reportedHeight = probe.height > 0 ? probe.height : art.height;
  const resolution =
    reportedWidth && reportedHeight ? `${reportedWidth}x${reportedHeight}` : undefined;
  const durationS = Number(probe.durationS.toFixed(2));
  const hasAudio = art.hasAudio ?? probe.hasAudio;

  // 8. jobs.json: the completed entry carries the artifact + the actual facts;
  //    the refund note and any failure text described interim states — the
  //    reconcile supersedes them
  const updated = await updateJob(paths, filmId, entry.job_id, (e) => {
    const next: VideoJobEntry = {
      ...e,
      status: 'completed',
      artifact_path: artifactPath,
      actual_cost_usd: art.costUsd,
      ...(art.realSeconds !== undefined ? { real_seconds: art.realSeconds } : {}),
      ...(reportedWidth !== undefined ? { width: reportedWidth } : {}),
      ...(reportedHeight !== undefined ? { height: reportedHeight } : {}),
      has_audio: hasAudio,
      fps,
      ...(resolution !== undefined ? { resolution } : {}),
      duration_s: durationS,
      qc_verdict: qc.verdict,
      qc_score: qc.score,
      qc_method: qc.qcMethod,
      qc_issues: qc.reasons,
    };
    delete next.note;
    delete next.error_verbatim;
    return next;
  });

  // 8b. ledger #9: the download is a TAKE on the shot, not only a jobs.json
  //     entry. Verdict comes from QC: kept/rejected when the VLM judged the
  //     take, pending when the signal-only gate deferred to review.
  await upsertTake(paths, filmId, entry.shot_id, {
    jobId: entry.job_id,
    verdict: takeVerdictFor(qc.verdict),
    costUsd: art.costUsd,
  });

  // 8c. artifact registry: canonical record (sha256, duration, metadata).
  const artifact = await registerArtifact(paths, filmId, artifactPath, {
    kind: 'video',
    assetId: entry.job_id,
    metadata: {
      shot_id: entry.shot_id,
      qc_verdict: qc.verdict,
      qc_score: qc.score,
      qc_method: qc.qcMethod,
      qc_issues: qc.reasons,
      duration_s: durationS,
    },
  });

  // 9. snake_case wire output; retention: Vultr keeps content 7 days —
  //    warn under 48h remaining so the take is re-downloaded, not lost
  const expiresIn = hoursUntil(st.expiresAt);
  return {
    job_id: updated.job_id,
    status: 'completed',
    artifact_path: updated.artifact_path!,
    artifact_id: artifact.asset_id,
    artifact_uri: artifact.uri,
    artifact_sha256: artifact.sha256,
    artifact_metadata_uri: artifact.metadata_uri,
    actual_cost_usd: updated.actual_cost_usd,
    ...(art.realSeconds !== undefined ? { real_length_s: art.realSeconds } : {}),
    ...(reportedWidth !== undefined ? { width: reportedWidth } : {}),
    ...(reportedHeight !== undefined ? { height: reportedHeight } : {}),
    has_audio: hasAudio,
    fps,
    ...(resolution !== undefined ? { resolution } : {}),
    duration_s: durationS,
    qc_verdict: qc.verdict,
    qc_score: qc.score,
    qc_method: qc.qcMethod,
    qc_issues: qc.reasons,
    ...(expiresIn !== null && expiresIn < 48
      ? { warning: `content expires in ${expiresIn}h — download or re-render` }
      : {}),
  };
}

/** Full job_download body: resolve handle → gate → status → result → finalize. */
export async function downloadJob(opts: {
  studioRoot: string;
  filmId: string;
  jobId: string;
  toolName?: string;
}): Promise<DownloadJobWire> {
  const paths = studioPaths(opts.studioRoot);
  const filmId = opts.filmId;
  const entry = await jobEntryOrThrow(paths, filmId, opts.jobId);

  // 3. one download per job: a second pass would reconcile the SAME charge
  //    twice. (A retry after a failed artifact write stays reachable — the
  //    entry gets no artifact_path until the write lands, and the ledger
  //    reconcile note keeps that path from double-accruing.)
  if (entry.artifact_path !== undefined) {
    throw errValidation(
      `job "${entry.job_id}" is already downloaded — artifact at ${entry.artifact_path}`,
      'use the stored artifact; re-running job_download would double the reconcile accrual',
    );
  }

  // 4. STUDIO_LIVE gate + lane — poll FIRST: content exists only on completed
  if (entry.lane === 'external_import') {
    throw errValidation(`job "${entry.job_id}" is already an imported video artifact`, 'use entry.artifact_path directly');
  }
  const lane = await resolveVideoLane(
    opts.studioRoot,
    entry.lane === 'omni' ? 'omni' : entry.lane === 'vertex' ? 'vertex' : 'vultr',
  );
  const jobRef = jobRefOf(entry);
  const st = await lane.status(jobRef);
  if (st.status !== 'completed') {
    if (st.status === 'failed') {
      // truthfulness: the refund law lives ONLY in job_status — this tool
      // cannot know whether the agent polled, so the NEXT points at the
      // (idempotent) poll instead of claiming a refund already ran
      throw errValidation(
        'job is failed, not completed',
        'failed jobs bill $0 — poll job_status to release the reserved estimate; re-render via repair_shot',
      );
    }
    if (st.status === 'cancelled' || st.status === 'expired') {
      // same truthfulness, dead-but-not-failed: job_status releases the
      // reserve (idempotent); this tool only refuses the download
      throw errValidation(
        `job is ${st.status}, not completed`,
        `${st.status} jobs bill $0 — poll job_status to release any reserved estimate`,
      );
    }
    throw errValidation(
      `job is ${st.status}, not completed — poll again`,
      'poll job_status until completed, then job_download',
    );
  }

  // 5. the download — usage.cost is the ACTUAL charge (the lane refuses a
  //    completed payload without it: money truth never silently zero)
  const art = await lane.result(jobRef);
  return finalizeJobDownload({
    studioRoot: opts.studioRoot,
    paths,
    filmId,
    entry,
    st,
    art,
    toolName: opts.toolName ?? 'job_download',
  });
}

export function registerVideoTools(server: McpServer, studioRoot: string): void {
  const paths = studioPaths(studioRoot);

  // The flagship: the shot's doctrine → one gated, budgeted, async H3/Vertex render.
  server.tool('render_shot', {
    shot_id: z.string(),
    film_id: z.string().optional(),
    quality: z.enum(['turbo', 'standard', 'max', 'ultra', '2K', '4K']).optional(),
    aspect_ratio: z.enum(['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']).optional(),
    chain_from_shot_id: z.string().optional(),
    first_frame_path: z.string().optional(),
    last_frame_path: z.string().optional(),
    lane: z.enum(['vultr', 'vertex', 'omni']).optional(),
    strict_staging: z.boolean().optional(),
    reference_video_path: z.string().optional(),
    reference_images: z.boolean().optional(),
    chain_to_shot_id: z.string().optional(),
    idempotency_key: z.string().optional(),
    allow_unanchored: z.boolean().optional(),
  }, async (a) => guard(async () => {
    // 1. args
    if (!a.shot_id.trim()) {
      throw errValidation('shot_id is required', 'pass the shot to render');
    }

    // 2. film: explicit id or the active one — VERIFIED (unknown → NOT_FOUND)
    await initStudio(paths);
    const filmId = a.film_id ?? (await getActiveFilm(paths));
    await filmMetaOrThrow(paths, filmId);

    // 3. shot exists
    const shot = await shotShow(paths, filmId, a.shot_id);

    // 3a. anchor-first: a contracted scene needs an approved keyframe of the
    //     active lighting contract (allow_unanchored is the explicit override).
    await assertKeyframeAnchor(paths, filmId, { id: shot.id, sequence: shot.sequence }, a.allow_unanchored === true);

    // 3b. frames-XOR-references: refuse the conflict before ANY file read
    if (a.reference_images && (a.first_frame_path?.trim() || a.last_frame_path?.trim() || a.reference_video_path?.trim() || a.chain_to_shot_id?.trim())) {
      throw errValidation(
        'reference_images cannot be combined with first_frame_path, last_frame_path, reference_video_path or chain_to_shot_id',
        'reference-to-video carries identity from the reference images alone — drop the frame/previz/chain args',
      );
    }

    const firstFrame = a.first_frame_path?.trim()
      ? await readRefImage(paths, studioRoot, filmId, a.first_frame_path)
      : undefined;
    let lastFrame = a.last_frame_path?.trim()
      ? await readRefImage(paths, studioRoot, filmId, a.last_frame_path)
      : undefined;
    // end-state plate: chain_to_shot_id sets this shot's LAST frame to its
    // successor's START plate (staged composite first, then the location
    // plate) so Omni's first+last interpolation lands where the next cut begins.
    if (!lastFrame && a.chain_to_shot_id?.trim()) {
      if (a.last_frame_path?.trim()) {
        throw errValidation(
          'pass either last_frame_path or chain_to_shot_id, not both',
          'chain_to_shot_id derives the end-state plate from the successor shot',
        );
      }
      const successor = await shotShow(paths, filmId, a.chain_to_shot_id); // NOT_FOUND before spend
      const tail = successor.id.split('-').pop() ?? successor.id;
      const stagedPath = `${paths.filmDir(filmId)}/refs/${tail}_staged.png`;
      try {
        lastFrame = { data: await readFile(stagedPath), mimeType: 'image/png' };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        const plate = await findPlate(paths, filmId, successor.refs);
        if (!plate) {
          throw errValidation(
            `successor shot "${a.chain_to_shot_id}" has no start plate (no refs/${tail}_staged.png and no location plate.png)`,
            'stage the successor first (staging_build / storyboard_build) or pass last_frame_path explicitly',
          );
        }
        lastFrame = { data: plate.data, mimeType: 'image/png' };
      }
    }
    let referenceVideos: Array<{ data: Buffer; mimeType: string }> | undefined;
    if (a.reference_video_path?.trim()) {
      const raw = a.reference_video_path;
      const mimeByExt: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
      const ext = raw.slice(raw.lastIndexOf('.')).toLowerCase();
      const mimeType = mimeByExt[ext];
      if (!mimeType) throw errValidation(`unsupported reference video type "${ext || raw}"`, 'reference videos must be .mp4, .mov or .webm (e.g. a previz_fetch previz.mp4)');
      const candidates = /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/') ? [raw] : [`${studioRoot}/${raw}`, `${paths.filmDir(filmId)}/${raw}`];
      let data: Buffer | undefined;
      for (const c of candidates) { try { data = await readFile(c); break; } catch { /* try next */ } }
      if (!data) throw errNotFound(`reference video not found: ${raw}`, 'use an absolute path, a STUDIO_ROOT-relative path, or fetch the previz first (previz_fetch)');
      referenceVideos = [{ data, mimeType }];
    }

    // identity reference images (reference-to-video): sheet.png per character,
    // plate.png per location, legality law enforced by loadReferenceImages.
    // frames-XOR-references: refuse combining with first/last frame or previz.
    let referenceImages: Array<{ data: Buffer; mimeType: string }> | undefined;
    if (a.reference_images) {
      referenceImages = await loadReferenceImages(paths, filmId, shot.refs);
    }

    // 4–8. the shared ladder (ONE copy — repair_shot reuses it verbatim).
    // The submit is the paid unit: one idempotency key, one submission. A
    // retried call replays the recorded handle instead of spending again.
    const { result: wire, replayed } = await withIdempotency(studioRoot, 'render_shot', a.idempotency_key, async () => {
      const sub = await submitShotRender({
        studioRoot,
        paths,
        filmId,
        shot,
        quality: a.quality ?? ('standard' as const),
        tool: 'render_shot',
        ...(firstFrame ? { firstFrame } : {}),
        ...(lastFrame ? { lastFrame } : {}),
        ...(referenceVideos ? { referenceVideos } : {}),
        ...(referenceImages ? { referenceImages } : {}),
        ...(a.lane ? { laneName: a.lane } : {}),
        ...(a.strict_staging ? { strictStaging: true } : {}),
        chainFromShotId: a.chain_from_shot_id,
        aspectRatio: a.aspect_ratio,
      });
      return {
        job_id: sub.jobId,
        status: 'pending' as const, // 202 → pending, per the submit contract
        estimated_cost_usd: sub.estimateUsd,
        duration_s: sub.durationS,
        real_length_s: sub.realLengthS, // omni returns requested length; H3 whole 24fps blocks run long
      };
    });

    // 9. snake_case wire output
    return out({ ...wire, ...(replayed ? { replayed: true } : {}) });
  }));

  // Lifecycle poll: lane.status → jobs.json entry updated in place. A dead
  // job (failed/cancelled/expired) records its provider error verbatim (on
  // failed entries) and RELEASES the reserved estimate — only completed jobs
  // bill, spec §12.1; the negative ledger line (note 'refund') is the record,
  // idempotent by ledger scan. The reconcile only ever happens on a completed
  // download.
  server.tool('job_status', {
    job_id: z.string(),
    film_id: z.string().optional(),
  }, async (a) => guard(async () => {
    // 1. args
    if (!a.job_id.trim()) {
      throw errValidation('job_id is required', 'pass the job_id from render_shot output');
    }

    // 2. film + handle (all local — no fetch yet)
    await initStudio(paths);
    const filmId = a.film_id ?? (await getActiveFilm(paths));
    await filmMetaOrThrow(paths, filmId);

    // 3–6. shared lifecycle core (pollJobWithLane): status → refund on dead →
    //      jobs.json in place → snake_case wire output
    return out(await pollJobStatus({ studioRoot, filmId, jobId: a.job_id, toolName: 'job_status' }));
  }));

  // The download: gate on completed → lane.result (content + usage.cost) →
  // RECONCILE the accrual → mp4 → jobs.json completed entry. No budget check
  // here BY DESIGN: the provider charged at completion — refusing the download
  // cannot uncharge, it would only block recovering paid content.
  server.tool('job_download', {
    job_id: z.string(),
    film_id: z.string().optional(),
  }, async (a) => guard(async () => {
    // 1. args
    if (!a.job_id.trim()) {
      throw errValidation('job_id is required', 'pass the job_id from render_shot output');
    }

    // 2. film + handle (local)
    await initStudio(paths);
    const filmId = a.film_id ?? (await getActiveFilm(paths));
    await filmMetaOrThrow(paths, filmId);

    // 3–9. shared lifecycle core (downloadJob): gate → status → result →
    //      reconcile → mp4 → probe → tail frame → QC → take → artifact
    return out(await downloadJob({ studioRoot, filmId, jobId: a.job_id, toolName: 'job_download' }));
  }));

  // The repair: v1 modes ONLY — extend (the agent's parent final-frame becomes
  // the child's first frame) and restyle (plain re-render of the same shot).
  // POST /v1/videos/edits is NOT wired (schema unverified — bring-up item,
  // see the file header); both modes submit plain /v1/videos child jobs with
  // parent_job_id lineage in jobs.json + the ledger line.
  server.tool('repair_shot', {
    shot_id: z.string(),
    parent_job_id: z.string(),
    mode: z.string(), // validated in the ladder — the refusal must name both v1 modes
    first_frame_path: z.string().optional(),
    film_id: z.string().optional(),
  }, async (a) => guard(async () => {
    // 1. args — mode first (pure arg check, precedes every resolution)
    if (!a.shot_id.trim()) {
      throw errValidation('shot_id is required', 'pass the shot to repair');
    }
    if (!a.parent_job_id.trim()) {
      throw errValidation(
        'parent_job_id is required',
        'pass the parent job_id from the earlier render_shot / repair_shot output',
      );
    }
    if (a.mode !== 'extend' && a.mode !== 'restyle') {
      throw errValidation(
        `mode "${a.mode}" is not a v1 repair mode`,
        "v1 modes: extend (first_frame_path = the parent's final-frame screenshot) or restyle (plain re-render of the same shot)",
      );
    }

    // 2. film: explicit id or the active one — VERIFIED
    await initStudio(paths);
    const filmId = a.film_id ?? (await getActiveFilm(paths));
    await filmMetaOrThrow(paths, filmId);

    // 3. shot exists
    const shot = await shotShow(paths, filmId, a.shot_id);

    // 4. the parent handle must exist — the lineage anchor
    const parentEntry = await jobEntryOrThrow(paths, filmId, a.parent_job_id);

    // 5. mode-specific first frame: extend takes the agent-supplied parent
    //    final-frame (path resolution + extension law, one copy in image.ts);
    //    restyle renders from the plate and refuses the arg loudly — a
    //    silently dropped key would turn a repair into a wrong take.
    let firstFrame: { data: Buffer; mimeType: string } | undefined;
    if (a.mode === 'extend') {
      if (!a.first_frame_path?.trim()) {
        throw errValidation(
          'first_frame_path is required for mode extend',
          "supply the parent's final-frame screenshot path (M3.5 will extract it; until then the agent screenshots the parent render)",
        );
      }
      firstFrame = await readRefImage(paths, studioRoot, filmId, a.first_frame_path);
    } else if (a.first_frame_path !== undefined) {
      throw errValidation(
        'first_frame_path applies only to mode extend',
        'restyle re-renders the same shot — the plate carries identity; drop the arg or switch to extend',
      );
    }

    // 6. the SAME render ladder (shared core — one copy): action → duration →
    //    firstFrame-or-plate → voices → geo → compose → gate → budget → submit
    const sub = await submitShotRender({
      studioRoot,
      paths,
      filmId,
      shot,
      quality: 'standard', // v1 repair renders standard (render_shot's default)
      ...(firstFrame !== undefined ? { firstFrame } : {}),
      ...(parentEntry.lane === 'omni' ? { laneName: 'omni' as const } : parentEntry.lane === 'vertex' ? { laneName: 'vertex' as const } : {}),
      tool: 'repair_shot',
      parentJobId: a.parent_job_id,
    });

    // 7. snake_case wire output — same shape as render_shot plus the lineage
    return out({
      job_id: sub.jobId,
      status: 'pending',
      estimated_cost_usd: sub.estimateUsd,
      duration_s: sub.durationS,
      real_length_s: sub.realLengthS,
      parent_job_id: a.parent_job_id,
    });
  }));

  server.tool(
    'video_import',
    'Ingests an externally rendered MP4/MOV take (e.g. from Google Flow Veo or BytePlus Lumina Seedance 2.5) into the film renders folder at $0 API cost, validates video streams via ffprobe, extracts tail_frame.png for continuity chaining, and runs automated QC scoring.',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      source_video_path: z.string(),
      source_platform: z.enum(['lumina_seedance', 'google_flow_veo', 'kling', 'local']).optional(),
    },
    async (a) =>
      guard(async () => {
        if (!a.shot_id.trim()) throw errValidation('shot_id is required', 'pass the target shot_id');
        if (!a.source_video_path.trim()) throw errValidation('source_video_path is required', 'pass an existing MP4/MOV file path');

        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        await filmMetaOrThrow(paths, filmId);
        const shot = await shotShow(paths, filmId, a.shot_id);

        const srcProbe = await probeMedia(a.source_video_path);
        if (
          !srcProbe.exists ||
          !srcProbe.hasVideo ||
          srcProbe.width <= 0 ||
          srcProbe.height <= 0 ||
          srcProbe.durationS <= 0.05 ||
          (srcProbe.nbFrames > 0 && srcProbe.nbFrames < 2)
        ) {
          throw errValidation(
            `source video failed ffprobe validation (${srcProbe.error ?? 'missing or corrupt video stream'}): ${a.source_video_path}`,
            'supply a playable non-corrupt MP4/MOV file with valid video frames',
          );
        }

        const jobId = `imp_${Date.now()}_${randomBytes(3).toString('hex')}`;
        const jobDir = `${paths.filmDir(filmId)}/renders/${jobId}`;
        const destPath = `${jobDir}/shot.mp4`;
        const tailFramePath = `${jobDir}/tail_frame.png`;
        await ensureDir(jobDir);
        await copyFile(a.source_video_path, destPath);

        try {
          await execFileAsync('ffmpeg', ['-y', '-sseof', '-0.1', '-i', destPath, '-frames:v', '1', '-q:v', '2', tailFramePath]);
        } catch {}

        const { referenceSheetPath, referenceSheetPaths, referencePlatePath, stagedPlatePath, successorPlatePath } =
          await resolveShotAuditRefs(paths, filmId, shot.refs ?? [], shot.id);
        const criticAuth = await resolveCriticAuth(studioRoot);
        const qc = await auditTake({
          mp4Path: destPath,
          shotId: shot.id,
          expectedAction: shot.action ?? '',
          referenceSheetPath,
          referenceSheetPaths,
          referencePlatePath,
          stagedPlatePath,
          successorPlatePath,
          dialogueLines: (shot.audioBlock?.dialogue ?? []).map((d) => d.line),
          durationS: srcProbe.durationS || shot.durationS || 5,
          ...criticAuth,
        });
        await billCriticAudit(paths, filmId, shot.id, jobId, qc);

        const resolution = `${srcProbe.width}x${srcProbe.height}`;
        const durationS = Number(srcProbe.durationS.toFixed(2));
        const entry: VideoJobEntry = {
          job_id: jobId,
          shot_id: shot.id,
          lane: 'external_import',
          status: 'completed',
          submitted_ts: new Date().toISOString(),
          prompt_version: `import:${a.source_platform ?? 'local'}`,
          artifact_path: destPath,
          actual_cost_usd: 0,
          width: srcProbe.width,
          height: srcProbe.height,
          has_audio: srcProbe.hasAudio,
          fps: srcProbe.fps,
          resolution,
          duration_s: durationS,
          qc_verdict: qc.verdict,
          qc_score: qc.score,
          qc_method: qc.qcMethod,
          qc_issues: qc.reasons,
          note: `imported from ${a.source_platform ?? 'local'} ($0 API cost)`,
        };
        await appendJob(paths, filmId, entry);

        await upsertTake(paths, filmId, shot.id, {
          jobId,
          verdict: takeVerdictFor(qc.verdict),
          costUsd: 0,
        });

        // The import is a real artifact too: one canonical registry record.
        await registerArtifact(paths, filmId, destPath, {
          kind: 'video',
          assetId: jobId,
          metadata: {
            shot_id: shot.id,
            source_platform: a.source_platform ?? 'local',
            qc_verdict: qc.verdict,
            qc_score: qc.score,
            qc_method: qc.qcMethod,
            duration_s: durationS,
          },
        });

        await appendLine(
          paths.ledgerPath(filmId),
          JSON.stringify({
            ts: new Date().toISOString(),
            film_id: filmId,
            tool: 'video_import',
            lane: 'external_import',
            shot_id: shot.id,
            job_id: jobId,
            cost_usd: 0,
            verdict: qc.verdict,
            qc_method: qc.qcMethod,
          }),
        );

        return out({
          job_id: jobId,
          shot_id: shot.id,
          status: 'completed',
          source_platform: a.source_platform ?? 'local',
          artifact_path: destPath,
          tail_frame_path: tailFramePath,
          actual_cost_usd: 0,
          width: srcProbe.width,
          height: srcProbe.height,
          fps: srcProbe.fps,
          has_audio: srcProbe.hasAudio,
          resolution,
          duration_s: durationS,
          qc_verdict: qc.verdict,
          qc_score: qc.score,
          qc_method: qc.qcMethod,
          qc_issues: qc.reasons,
        });
      }),
  );
}
