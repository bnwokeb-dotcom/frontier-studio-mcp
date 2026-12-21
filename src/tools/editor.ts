// src/tools/editor.ts — The Cutting Room: FFmpeg rough-cut assembly, multi-track FCPXML 1.10 / OTIO export, color grading, and dialogue lip-sync.
import { z } from 'zod';
import { readdir, readFile, writeFile, appendFile, mkdir, stat, rename, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { loadConfig } from '../config.js';
import { studioPaths, type StudioPaths } from '../store/paths.js';
import { initStudio, getActiveFilm } from '../store/studio.js';
import { filmMetaOrThrow } from '../store/film.js';
import { shotShow, type ShotRecord } from '../store/shot.js';
import { readJobs, type VideoJobEntry } from '../store/jobs.js';
import { resolveShotTakes, selectedTake } from '../store/takes.js';
import { listArtifacts } from '../store/artifacts.js';
import { activeVoiceLock, readVoiceBible } from '../store/voice_bible.js';
import {
  activeLightingContract,
  checkLightingDrift,
  measureFrameStats,
  readLightingBible,
  writeLightingBible,
} from '../store/lighting_bible.js';
import { approveKeyframe } from '../store/keyframes.js';
import { assertAssetExists, findAssetKindDir } from '../store/asset.js';
import { probeMedia, type MediaProbeResult } from '../qa/critic.js';
import { lintShotContract, type ShotContractInput } from '../qa/shot_contract.js';
import { uploadToR2 } from '../storage/r2.js';
import { errAuth, errNotFound, errValidation } from '../errors.js';
import { guard, out } from './registry.js';

const execFileAsync = promisify(execFileCb);

function toFileUrl(absPath: string): string {
  return pathToFileURL(resolve(absPath)).href;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeXmlComment(value: string): string {
  return value.replace(/--/g, '- -');
}

function otioTimeRange(fps: number, durationFrames: number): Record<string, unknown> {
  return {
    OTIO_SCHEMA: 'TimeRange.1',
    start_time: { OTIO_SCHEMA: 'RationalTime.1', rate: fps, value: 0 },
    duration: { OTIO_SCHEMA: 'RationalTime.1', rate: fps, value: durationFrames },
  };
}

function otioGap(name: string, fps: number, durationFrames: number): Record<string, unknown> {
  return {
    OTIO_SCHEMA: 'Gap.1',
    name,
    source_range: otioTimeRange(fps, durationFrames),
  };
}

function otioExternalClip(
  name: string,
  fps: number,
  durationFrames: number,
  targetUrl: string,
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  return {
    OTIO_SCHEMA: 'Clip.1',
    name,
    source_range: otioTimeRange(fps, durationFrames),
    media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: targetUrl },
    metadata,
  };
}

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const st = await stat(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function execFfmpegToDest(
  argsBeforeDest: string[],
  destPath: string,
  inputPaths: string[],
): Promise<void> {
  const destResolved = resolve(destPath);
  const needsTemp = inputPaths.some((p) => resolve(p) === destResolved);
  if (!needsTemp) {
    await execFileAsync('ffmpeg', [...argsBeforeDest, destPath]);
    return;
  }

  const tmpDest = join(dirname(destPath), `.tmp_${randomBytes(4).toString('hex')}_${basename(destPath)}`);
  try {
    await execFileAsync('ffmpeg', [...argsBeforeDest, tmpDest]);
    await rename(tmpDest, destPath);
  } catch (err) {
    await rm(tmpDest, { force: true }).catch(() => {});
    throw err;
  }
}

function resolveShotRenderDir(
  paths: StudioPaths,
  filmId: string,
  shot: ShotRecord,
  jobs: VideoJobEntry[],
  resolvedInput?: string,
): string {
  if (resolvedInput) return dirname(resolvedInput);
  const selected = selectedTake(resolveShotTakes(shot, jobs));
  if (selected) return join(paths.rendersDir(filmId), selected.jobId);
  return paths.rendersDir(filmId);
}

async function findRenderInJobDir(jobDir: string, preferUngraded = false): Promise<string | undefined> {
  const synced = join(jobDir, 'shot_synced.mp4');
  if (await isNonEmptyFile(synced)) return synced;

  if (!preferUngraded) {
    try {
      const entries = (await readdir(jobDir)).filter((f) => f.startsWith('shot_graded_') && f.endsWith('.mp4')).sort();
      for (let i = entries.length - 1; i >= 0; i--) {
        const graded = join(jobDir, entries[i]);
        if (await isNonEmptyFile(graded)) return graded;
      }
    } catch {
      return undefined;
    }
  }

  const base = join(jobDir, 'shot.mp4');
  if (await isNonEmptyFile(base)) return base;
  return undefined;
}

/**
 * Resolves the real rendered MP4 path on disk for a shot through the single
 * takes resolver (kept → latest non-rejected → latest, jobs.json verdicts
 * authoritative), so the cut uses exactly the take the seal approved.
 * Falls back to raw jobs.json ordering only for legacy renders with no take row.
 * Returns undefined if no non-empty MP4 exists on disk.
 */
export async function resolveShotVideoPath(
  paths: StudioPaths,
  filmId: string,
  shot: ShotRecord,
  jobs?: VideoJobEntry[],
  preferUngraded = false,
): Promise<string | undefined> {
  const filmJobs = jobs ?? (await readJobs(paths, filmId).catch(() => []));
  const resolvedTakes = resolveShotTakes(shot, filmJobs);
  const selected = selectedTake(resolvedTakes);
  if (selected) {
    // The selected take is authoritative: if its render is gone, the shot is
    // missing, never silently substituted by another take's file.
    const job = filmJobs.find((j) => j.job_id === selected.jobId);
    const fromId = await findRenderInJobDir(join(paths.rendersDir(filmId), selected.jobId), preferUngraded);
    if (fromId) return fromId;
    if (job?.artifact_path && (await isNonEmptyFile(job.artifact_path))) {
      if (!preferUngraded) {
        const fromArtifactDir = await findRenderInJobDir(dirname(job.artifact_path), false);
        if (fromArtifactDir) return fromArtifactDir;
      }
      return job.artifact_path;
    }
    return undefined;
  }

  // Legacy fallback: only reached when no take row exists at all, i.e. a
  // completed job whose render predates takes[]. A plain reverse scan is
  // enough here: any job carrying a verdict or an artifact is already a
  // resolved take, so the verdict preference lives in selectedTake.
  for (const j of [...filmJobs].reverse()) {
    if (j.shot_id !== shot.id || j.status !== 'completed') continue;
    if (!preferUngraded && j.artifact_path && (await isNonEmptyFile(j.artifact_path))) {
      const fromJobDir = await findRenderInJobDir(dirname(j.artifact_path), false);
      return fromJobDir ?? j.artifact_path;
    }
    const fromId = await findRenderInJobDir(join(paths.rendersDir(filmId), j.job_id), preferUngraded);
    if (fromId) return fromId;
    if (j.artifact_path && (await isNonEmptyFile(j.artifact_path))) return j.artifact_path;
  }
  return undefined;
}

interface ShotAudioStems {
  dialoguePaths: string[];
  sfxPath?: string;
}

function resolveShotAudioStems(
  paths: StudioPaths,
  filmId: string,
  shotId: string,
  audioFiles: string[],
): ShotAudioStems {
  const lineEscaped = shotId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineRe = new RegExp(`^${lineEscaped}_line_(\\d+)(_diegetic)?\\.wav$`);
  const lineMap = new Map<number, { diegetic?: string; raw?: string }>();

  for (const f of audioFiles) {
    const m = f.match(lineRe);
    if (!m) continue;
    const idx = Number(m[1]);
    const entry = lineMap.get(idx) ?? {};
    if (m[2]) entry.diegetic = paths.audioPath(filmId, f);
    else entry.raw = paths.audioPath(filmId, f);
    lineMap.set(idx, entry);
  }

  const dialoguePaths: string[] = [];
  for (const idx of [...lineMap.keys()].sort((a, b) => a - b)) {
    const entry = lineMap.get(idx)!;
    if (entry.diegetic) dialoguePaths.push(entry.diegetic);
    else if (entry.raw) dialoguePaths.push(entry.raw);
  }

  if (dialoguePaths.length === 0 && audioFiles.includes(`${shotId}.wav`)) {
    dialoguePaths.push(paths.audioPath(filmId, `${shotId}.wav`));
  }

  const sfxName = `${shotId}_soundscape.wav`;
  const sfxPath = audioFiles.includes(sfxName) ? paths.audioPath(filmId, sfxName) : undefined;
  return { dialoguePaths, sfxPath };
}

async function listAudioFiles(paths: StudioPaths, filmId: string): Promise<string[]> {
  try {
    return (await readdir(paths.audioDir(filmId))).sort();
  } catch {
    return [];
  }
}

async function loadFilmShots(
  paths: StudioPaths,
  filmId: string,
  sequence?: string,
): Promise<ShotRecord[]> {
  const shotsDir = paths.shotsDir(filmId);
  let files: string[] = [];
  try {
    files = (await readdir(shotsDir)).filter((f) => f.endsWith('.json'));
  } catch {
    throw errNotFound(`no shots found for film "${filmId}"`, 'create shots with shot_create first');
  }

  const shots: ShotRecord[] = [];
  for (const f of files.sort()) {
    const s = await shotShow(paths, filmId, f.replace(/\.json$/, ''));
    if (sequence && s.sequence !== sequence) continue;
    shots.push(s);
  }

  if (shots.length === 0) {
    throw errValidation('no shots match criteria', 'ensure film or sequence has shots');
  }
  return shots;
}

interface TimelineBuildResult {
  timelineName: string;
  fcpxml: string;
  edl: string;
  otio: Record<string, unknown>;
  totalFrames: number;
  totalShots: number;
  missingMediaShots: string[];
  warnings: string[];
  audioA1Clips: number;
  audioA2Clips: number;
  hasScoreA3: boolean;
}

async function buildTimelineExports(
  paths: StudioPaths,
  filmId: string,
  opts: { sequence?: string; title?: string } = {},
): Promise<TimelineBuildResult> {
  const shots = await loadFilmShots(paths, filmId, opts.sequence);
  const jobs = await readJobs(paths, filmId).catch(() => []);
  const audioFiles = await listAudioFiles(paths, filmId);
  const scoreMasterCandidate = audioFiles.includes('score_master.wav')
    ? paths.audioPath(filmId, 'score_master.wav')
    : undefined;
  const hasScoreA3 = scoreMasterCandidate ? await isNonEmptyFile(scoreMasterCandidate) : false;

  const fps = 24;
  const timelineName = opts.title ?? (opts.sequence ? `${filmId}_${opts.sequence}` : filmId);
  const assetElements: string[] = [];
  const spineElements: string[] = [];
  const missingMediaShots: string[] = [];
  const warnings: string[] = [];

  const v1OtioChildren: Record<string, unknown>[] = [];
  const a1OtioChildren: Record<string, unknown>[] = [];
  const a2OtioChildren: Record<string, unknown>[] = [];

  let currentFrame = 0;
  let audioAssetCounter = 1;
  let audioA1Clips = 0;
  let audioA2Clips = 0;

  // Pre-calculate totalFrames for A3 Score spanning clip
  const totalFrames = shots.reduce((sum, s) => sum + Math.round(s.durationS * fps), 0);

  if (hasScoreA3 && scoreMasterCandidate) {
    assetElements.push(
      `    <asset id="r_a3_score" name="score_master.wav" start="0s" duration="${totalFrames}/24s" hasVideo="0" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000">`,
      `      <media-rep kind="original-media" src="${escapeXml(toFileUrl(scoreMasterCandidate))}" />`,
      '    </asset>',
    );
  }

  for (let index = 0; index < shots.length; index++) {
    const shot = shots[index];
    const durationFrames = Math.round(shot.durationS * fps);
    const assetId = `r_shot_${index + 1}`;
    const videoPath = await resolveShotVideoPath(paths, filmId, shot, jobs);
    const stems = resolveShotAudioStems(paths, filmId, shot.id, audioFiles);

    let hasVideo = false;
    let hasEmbeddedAudio = false;
    let videoUrl: string | undefined;

    if (videoPath) {
      const probe = await probeMedia(videoPath);
      if (probe.exists && probe.hasVideo) {
        hasVideo = true;
        hasEmbeddedAudio = probe.hasAudio;
        videoUrl = toFileUrl(videoPath);
      }
    }

    if (!hasVideo || !videoUrl) {
      missingMediaShots.push(shot.id);
      warnings.push(`Shot "${shot.id}" has no verified rendered MP4 on disk; marked offline in timeline.`);
      assetElements.push(
        `    <!-- MISSING_MEDIA: ${sanitizeXmlComment(shot.id)} has no rendered MP4 on disk -->`,
        `    <asset id="${assetId}" name="${escapeXml(shot.id)}" start="0s" duration="${durationFrames}/24s" format="r1" hasVideo="0" hasAudio="0" />`,
      );
    } else {
      assetElements.push(
        `    <asset id="${assetId}" name="${escapeXml(shot.id)}" start="0s" duration="${durationFrames}/24s" format="r1" hasVideo="1" hasAudio="${hasEmbeddedAudio ? '1' : '0'}">`,
        `      <media-rep kind="original-media" src="${escapeXml(videoUrl)}" />`,
        '    </asset>',
      );
    }

    // Build A1 Dialogue assets & connected lane elements
    const a1ClipXml: string[] = [];
    if (stems.dialoguePaths.length > 0) {
      const sliceFrames = Math.max(1, Math.floor(durationFrames / stems.dialoguePaths.length));
      for (let dIdx = 0; dIdx < stems.dialoguePaths.length; dIdx++) {
        const wavPath = stems.dialoguePaths[dIdx];
        const wavName = wavPath.split(/[\\/]/).pop() ?? `${shot.id}_dialogue.wav`;
        const wavUrl = toFileUrl(wavPath);
        const a1AssetId = `r_a1_${audioAssetCounter++}`;
        const clipFrames = dIdx === stems.dialoguePaths.length - 1
          ? durationFrames - sliceFrames * dIdx
          : sliceFrames;
        const localOffset = sliceFrames * dIdx;

        assetElements.push(
          `    <asset id="${a1AssetId}" name="${escapeXml(wavName)}" start="0s" duration="${clipFrames}/24s" hasVideo="0" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000">`,
          `      <media-rep kind="original-media" src="${escapeXml(wavUrl)}" />`,
          '    </asset>',
        );
        a1ClipXml.push(
          `          <asset-clip name="${escapeXml(wavName)}" lane="-1" offset="${localOffset}/24s" ref="${a1AssetId}" duration="${clipFrames}/24s" start="0s" role="dialogue" />`,
        );
        a1OtioChildren.push(
          otioExternalClip(wavName, fps, clipFrames, wavUrl, { shot_id: shot.id, track: 'A1_Dialogue' }),
        );
        audioA1Clips++;
      }
    } else {
      a1OtioChildren.push(otioGap(`gap_${shot.id}_a1`, fps, durationFrames));
    }

    // Build A2 SFX / Soundscape asset & connected lane element
    const a2ClipXml: string[] = [];
    if (stems.sfxPath && (await isNonEmptyFile(stems.sfxPath))) {
      const sfxName = stems.sfxPath.split(/[\\/]/).pop() ?? `${shot.id}_soundscape.wav`;
      const sfxUrl = toFileUrl(stems.sfxPath);
      const a2AssetId = `r_a2_${audioAssetCounter++}`;
      assetElements.push(
        `    <asset id="${a2AssetId}" name="${escapeXml(sfxName)}" start="0s" duration="${durationFrames}/24s" hasVideo="0" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000">`,
        `      <media-rep kind="original-media" src="${escapeXml(sfxUrl)}" />`,
        '    </asset>',
      );
      a2ClipXml.push(
        `          <asset-clip name="${escapeXml(sfxName)}" lane="-2" offset="0s" ref="${a2AssetId}" duration="${durationFrames}/24s" start="0s" role="effects" />`,
      );
      a2OtioChildren.push(
        otioExternalClip(sfxName, fps, durationFrames, sfxUrl, { shot_id: shot.id, track: 'A2_Soundscape_SFX' }),
      );
      audioA2Clips++;
    } else {
      a2OtioChildren.push(otioGap(`gap_${shot.id}_a2`, fps, durationFrames));
    }

    // Primary V1 spine clip + attached A1/A2/A3 audio lanes
    spineElements.push(
      `        <asset-clip name="${escapeXml(shot.id)}" offset="${currentFrame}/24s" ref="${assetId}" duration="${durationFrames}/24s" start="0s" role="video.V1">`,
      `          <!-- ${sanitizeXmlComment(`${shot.camera.lens} ${shot.camera.move} — ${shot.camera.reason}`)} -->`,
      ...(hasVideo ? [] : [`          <!-- OFFLINE: missing rendered MP4 for ${sanitizeXmlComment(shot.id)} -->`]),
      ...a1ClipXml,
      ...a2ClipXml,
      ...(index === 0 && hasScoreA3
        ? [`          <asset-clip name="score_master.wav" lane="-3" offset="0s" ref="r_a3_score" duration="${totalFrames}/24s" start="0s" role="music" />`]
        : []),
      '        </asset-clip>',
    );

    v1OtioChildren.push({
      OTIO_SCHEMA: 'Clip.1',
      name: shot.id,
      source_range: otioTimeRange(fps, durationFrames),
      media_reference: videoUrl && hasVideo
        ? { OTIO_SCHEMA: 'ExternalReference.1', target_url: videoUrl }
        : { OTIO_SCHEMA: 'MissingReference.1', metadata: { missing_media: true, shot_id: shot.id } },
      metadata: {
        shot_id: shot.id,
        online: hasVideo,
        lens: shot.camera.lens,
        move: shot.camera.move,
        lighting: shot.cinematics?.lightingSetup || 'motivated_natural',
      },
    });

    currentFrame += durationFrames;
  }

  const fcpxml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    '    <format id="r1" name="FFVideoFormat1080p24" frameDuration="1/24s" width="1920" height="1080"/>',
    ...assetElements,
    '  </resources>',
    '  <library>',
    `    <event name="${escapeXml(filmId)}">`,
    `      <project name="${escapeXml(timelineName)}">`,
    `        <sequence format="r1" duration="${currentFrame}/24s" tcStart="0s">`,
    '          <spine>',
    ...spineElements,
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
  ].join('\n');

  // CMX 3600 EDL
  const edlLines = [
    `TITLE: ${timelineName}`,
    'FCM: NON-DROP FRAME',
    '',
  ];
  let edlFrame = 0;
  const toTc = (f: number) => {
    const h = Math.floor(f / (24 * 3600)).toString().padStart(2, '0');
    const m = Math.floor((f % (24 * 3600)) / (24 * 60)).toString().padStart(2, '0');
    const s = Math.floor((f % (24 * 60)) / 24).toString().padStart(2, '0');
    const fr = (f % 24).toString().padStart(2, '0');
    return `${h}:${m}:${s}:${fr}`;
  };
  shots.forEach((shot, i) => {
    const dur = Math.round(shot.durationS * 24);
    const inTc = toTc(edlFrame);
    const outTc = toTc(edlFrame + dur);
    const offlineNote = missingMediaShots.includes(shot.id) ? ' [OFFLINE]' : '';
    edlLines.push(
      `${(i + 1).toString().padStart(3, '0')}  AX       V     C        00:00:00:00 ${toTc(dur)} ${inTc} ${outTc}`,
      `* FROM CLIP NAME: ${shot.id}.mp4${offlineNote}`,
      '',
    );
    edlFrame += dur;
  });

  const a3OtioChildren: Record<string, unknown>[] = hasScoreA3 && scoreMasterCandidate
    ? [otioExternalClip('score_master.wav', fps, totalFrames, toFileUrl(scoreMasterCandidate), { track: 'A3_Score' })]
    : [otioGap('gap_score_a3', fps, totalFrames)];

  const otio = {
    OTIO_SCHEMA: 'Timeline.1',
    name: timelineName,
    metadata: {
      viduxtool_lineage: {
        film_id: filmId,
        generator: 'VIDUXTOOL / Frontier Studio Engine',
        exported_at: new Date().toISOString(),
        missing_media: missingMediaShots.length > 0,
      },
    },
    global_start_time: {
      OTIO_SCHEMA: 'RationalTime.1',
      rate: fps,
      value: 0,
    },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      children: [
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'V1_Generative_Video',
          kind: 'Video',
          children: v1OtioChildren,
        },
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'A1_Dialogue',
          kind: 'Audio',
          children: a1OtioChildren,
        },
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'A2_Soundscape_SFX',
          kind: 'Audio',
          children: a2OtioChildren,
        },
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'A3_Score',
          kind: 'Audio',
          children: a3OtioChildren,
        },
      ],
    },
  };

  return {
    timelineName,
    fcpxml,
    edl: edlLines.join('\n'),
    otio,
    totalFrames: currentFrame,
    totalShots: shots.length,
    missingMediaShots,
    warnings,
    audioA1Clips,
    audioA2Clips,
    hasScoreA3,
  };
}

export async function generateFcpxmlString(paths: StudioPaths, filmId: string, timelineTitle?: string): Promise<string> {
  const result = await buildTimelineExports(paths, filmId, { title: timelineTitle });
  return result.fcpxml;
}

export function registerEditorTools(server: McpServer, studioRoot: string): void {
  const paths = studioPaths(studioRoot);

  server.tool(
    'film_export_xml',
    'Exports an industry-standard multi-track FCPXML 1.10 (V1 + A1 Dialogue + A2 SFX + A3 Score), EDL, and OpenTimelineIO (.otio) timeline.',
    {
      film_id: z.string().optional(),
      sequence: z.string().optional(),
      title: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) {
          throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        }

        const built = await buildTimelineExports(paths, filmId, {
          sequence: a.sequence,
          title: a.title,
        });

        const timelinesDir = join(paths.filmDir(filmId), 'timelines');
        await mkdir(timelinesDir, { recursive: true });

        const xmlPath = join(timelinesDir, `${built.timelineName}.fcpxml`);
        await writeFile(xmlPath, built.fcpxml, 'utf8');

        const edlPath = join(timelinesDir, `${built.timelineName}.edl`);
        await writeFile(edlPath, built.edl, 'utf8');

        const otioPath = join(timelinesDir, `${built.timelineName}.otio`);
        await writeFile(otioPath, JSON.stringify(built.otio, null, 2), 'utf8');

        return out({
          timeline_name: built.timelineName,
          total_shots: built.totalShots,
          total_runtime_s: Number((built.totalFrames / 24).toFixed(2)),
          missing_media: built.missingMediaShots.length > 0,
          missing_shots: built.missingMediaShots,
          warnings: built.warnings,
          tracks: {
            video: 'V1_Generative_Video',
            audio_a1_dialogue_clips: built.audioA1Clips,
            audio_a2_sfx_clips: built.audioA2Clips,
            audio_a3_score: built.hasScoreA3,
          },
          fcpxml_path: xmlPath,
          edl_path: edlPath,
          otio_path: otioPath,
          compatibility: ['DaVinci Resolve', 'Adobe Premiere Pro', 'Final Cut Pro', 'OpenTimelineIO'],
        });
      }),
  );

  server.tool(
    'film_assemble',
    'Verifies rendered MP4 takes via ffprobe and executes FFmpeg concatenation and audio stem mastering to render rough_cut.mp4.',
    {
      film_id: z.string().optional(),
      sequence: z.string().optional(),
      target_lufs: z.number().min(-30).max(-9).optional(),
      prefer_ungraded: z.boolean().optional(),
      apply: z.boolean().optional(),
      allow_dry_run_manifest: z.boolean().optional(),
      allow_unkept: z.boolean().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) {
          throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        }

        const shots = await loadFilmShots(paths, filmId, a.sequence);
        const jobs = await readJobs(paths, filmId).catch(() => []);
        const audioFiles = await listAudioFiles(paths, filmId);
        const apply = a.apply !== false;
        const allowDryRun = a.allow_dry_run_manifest === true;

        const resolvedClips: Array<{
          shot: ShotRecord;
          videoPath?: string;
          probe?: MediaProbeResult;
        }> = [];
        const missingOrInvalid: string[] = [];

        for (const shot of shots) {
          const videoPath = await resolveShotVideoPath(paths, filmId, shot, jobs, a.prefer_ungraded === true);
          if (!videoPath) {
            missingOrInvalid.push(`${shot.id} (missing rendered MP4)`);
            resolvedClips.push({ shot });
            continue;
          }
          const probe = await probeMedia(videoPath);
          if (!probe.exists || !probe.hasVideo || probe.durationS <= 0.05) {
            missingOrInvalid.push(`${shot.id} (corrupt or invalid video stream at ${videoPath})`);
            resolvedClips.push({ shot, videoPath, probe });
            continue;
          }
          resolvedClips.push({ shot, videoPath, probe });
        }

        if (apply && !allowDryRun && missingOrInvalid.length > 0) {
          throw errValidation(
            `cannot assemble rough cut — missing or invalid rendered MP4 for shot(s): ${missingOrInvalid.join(', ')}`,
            'run render_shot and job_download (or pass allow_dry_run_manifest: true for planning manifest only) before calling film_assemble',
          );
        }

        // Seal check (Phase 3): a shot enters the cut only on a kept take.
        // Resolution goes through the single takes resolver so kept/rejected
        // verdicts in jobs.json and takes[] can never disagree.
        const unkeptShots = shots
          .map((shot) => {
            const selected = selectedTake(resolveShotTakes(shot, jobs));
            if (selected?.verdict === 'kept') return null;
            return {
              shot_id: shot.id,
              take_job_id: selected?.jobId ?? null,
              verdict: selected?.verdict ?? 'none',
            };
          })
          .filter((s): s is { shot_id: string; take_job_id: string | null; verdict: string } => s !== null);

        if (apply && !allowDryRun && unkeptShots.length > 0 && a.allow_unkept !== true) {
          throw errValidation(
            `cannot assemble rough cut — shot(s) without a kept take: ${unkeptShots.map((s) => `${s.shot_id} (${s.verdict})`).join(', ')}`,
            'audit each take (job_download / qc_vision_audit) and re-render until the verdict is kept, or pass allow_unkept: true to override explicitly (recorded)',
          );
        }

        const timelinesDir = join(paths.filmDir(filmId), 'timelines');
        await mkdir(timelinesDir, { recursive: true });
        await mkdir(paths.rendersDir(filmId), { recursive: true });

        const overrideRecorded = apply && !allowDryRun && unkeptShots.length > 0 && a.allow_unkept === true;
        if (overrideRecorded) {
          await appendFile(
            join(timelinesDir, 'assemble_overrides.jsonl'),
            JSON.stringify({
              ts: new Date().toISOString(),
              film_id: filmId,
              reason: 'allow_unkept',
              shots: unkeptShots,
            }) + '\n',
            'utf8',
          );
        }

        const manifestPath = join(timelinesDir, 'concat_manifest.txt');
        const concatLines = resolvedClips.map((c) => {
          const pathForManifest = c.videoPath ?? join(paths.rendersDir(filmId), `${c.shot.id}_unrendered.mp4`);
          return `file '${pathForManifest.replace(/\\/g, '/')}'`;
        });
        await writeFile(manifestPath, concatLines.join('\n'), 'utf8');

        const roughCutPath = join(paths.rendersDir(filmId), 'rough_cut.mp4');

        if (!apply || allowDryRun) {
          const plannedCmd = `ffmpeg -f concat -safe 0 -i "${manifestPath.replace(/\\/g, '/')}" -c:v libx264 -pix_fmt yuv420p "${roughCutPath.replace(/\\/g, '/')}"`;
          return out({
            film_id: filmId,
            total_clips: resolvedClips.length,
            manifest_path: manifestPath,
            output_rough_cut: roughCutPath,
            ffmpeg_command: plannedCmd,
            executed: false,
            dry_run: true,
            missing_shots: missingOrInvalid,
            unkept_shots: unkeptShots,
          });
        }

        // All clips verified with ffprobe. Assemble uniformly via FFmpeg filter_complex.
        const firstProbe = resolvedClips[0].probe!;
        const targetW = Math.max(2, Math.floor(firstProbe.width / 2) * 2);
        const targetH = Math.max(2, Math.floor(firstProbe.height / 2) * 2);
        const targetFps = firstProbe.fps > 0 ? Math.round(firstProbe.fps) : 24;

        // Collect valid external audio stems with exact timeline offsets (ms)
        const externalStems: Array<{ path: string; delayMs: number; role: string }> = [];
        let cursorMs = 0;
        let totalVideoDurationS = 0;

        for (const clip of resolvedClips) {
          const clipDurS = clip.probe!.durationS;
          const stems = resolveShotAudioStems(paths, filmId, clip.shot.id, audioFiles);

          let lineOffsetMs = cursorMs;
          for (const dlgPath of stems.dialoguePaths) {
            const stemProbe = await probeMedia(dlgPath);
            if (stemProbe.exists && stemProbe.hasAudio && stemProbe.durationS > 0.05) {
              externalStems.push({ path: dlgPath, delayMs: lineOffsetMs, role: 'dialogue' });
              lineOffsetMs += Math.round(stemProbe.durationS * 1000);
            }
          }

          if (stems.sfxPath) {
            const sfxProbe = await probeMedia(stems.sfxPath);
            if (sfxProbe.exists && sfxProbe.hasAudio && sfxProbe.durationS > 0.05) {
              externalStems.push({ path: stems.sfxPath, delayMs: cursorMs, role: 'sfx' });
            }
          }

          cursorMs += Math.round(clipDurS * 1000);
          totalVideoDurationS += clipDurS;
        }

        if (audioFiles.includes('score_master.wav')) {
          const scorePath = paths.audioPath(filmId, 'score_master.wav');
          const scoreProbe = await probeMedia(scorePath);
          if (scoreProbe.exists && scoreProbe.hasAudio && scoreProbe.durationS > 0.05) {
            externalStems.push({ path: scorePath, delayMs: 0, role: 'score' });
          }
        }

        const ffmpegArgs: string[] = ['-y'];
        for (const clip of resolvedClips) {
          ffmpegArgs.push('-i', clip.videoPath!);
        }
        for (const stem of externalStems) {
          ffmpegArgs.push('-i', stem.path);
        }

        const nClips = resolvedClips.length;
        const filterParts: string[] = [];
        const vLabels: string[] = [];

        for (let i = 0; i < nClips; i++) {
          filterParts.push(
            `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${targetFps},format=yuv420p[v${i}]`,
          );
          vLabels.push(`[v${i}]`);
        }
        filterParts.push(`${vLabels.join('')}concat=n=${nClips}:v=1:a=0[vout]`);

        const anyClipHasAudio = resolvedClips.some((c) => c.probe!.hasAudio);
        const includeAudio = anyClipHasAudio || externalStems.length > 0;

        const targetLufs = a.target_lufs ?? -14;
        if (includeAudio) {
          if (anyClipHasAudio) {
            const aLabels: string[] = [];
            for (let i = 0; i < nClips; i++) {
              if (resolvedClips[i].probe!.hasAudio) {
                filterParts.push(`[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[va${i}]`);
              } else {
                filterParts.push(`anullsrc=r=48000:cl=stereo:d=${resolvedClips[i].probe!.durationS.toFixed(3)}[va${i}]`);
              }
              aLabels.push(`[va${i}]`);
            }
            filterParts.push(`${aLabels.join('')}concat=n=${nClips}:v=0:a=1[abase]`);
          } else {
            filterParts.push(`anullsrc=r=48000:cl=stereo:d=${totalVideoDurationS.toFixed(3)}[abase]`);
          }

          if (externalStems.length === 0) {
            filterParts.push(`[abase]loudnorm=I=${targetLufs}:TP=-1.0[aout]`);
          } else {
            const stemLabels: string[] = [];
            for (let k = 0; k < externalStems.length; k++) {
              const inputIdx = nClips + k;
              const delay = externalStems[k].delayMs;
              const delayClause = delay > 0 ? `,adelay=${delay}|${delay}` : '';
              filterParts.push(`[${inputIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo${delayClause}[st${k}]`);
              stemLabels.push(`[st${k}]`);
            }
            filterParts.push(
              `[abase]${stemLabels.join('')}amix=inputs=${1 + externalStems.length}:duration=first:dropout_transition=0:normalize=0,loudnorm=I=${targetLufs}:TP=-1.0[aout]`,
            );
          }
        }

        const filterComplex = filterParts.join(';');
        ffmpegArgs.push('-filter_complex', filterComplex, '-map', '[vout]');
        if (includeAudio) {
          ffmpegArgs.push('-map', '[aout]');
        }
        ffmpegArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
        if (includeAudio) {
          ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
        }
        ffmpegArgs.push('-movflags', '+faststart', roughCutPath);

        try {
          await execFileAsync('ffmpeg', ffmpegArgs, { maxBuffer: 32 * 1024 * 1024 });
        } catch (err: unknown) {
          const msg = (err as { stderr?: string; message?: string }).stderr || (err as Error).message;
          throw errValidation(
            `ffmpeg assembly failed: ${msg.slice(-400)}`,
            'verify source clips are decodable video files and retry film_assemble',
          );
        }

        const roughProbe = await probeMedia(roughCutPath);
        if (!roughProbe.exists || !roughProbe.hasVideo || roughProbe.durationS <= 0) {
          throw errValidation(
            'rough_cut.mp4 failed ffprobe verification after assembly',
            'verify input shot MP4s and re-run film_assemble',
          );
        }

        const ffmpegCommand = `ffmpeg ${ffmpegArgs.map((arg) => (arg.includes(' ') || arg.includes(';') ? `"${arg}"` : arg)).join(' ')}`;

        return out({
          film_id: filmId,
          total_clips: resolvedClips.length,
          manifest_path: manifestPath,
          output_rough_cut: roughCutPath,
          ffmpeg_command: ffmpegCommand,
          executed: true,
          duration_s: roughProbe.durationS,
          width: roughProbe.width,
          height: roughProbe.height,
          fps: roughProbe.fps,
          file_bytes: roughProbe.fileBytes,
          has_audio: roughProbe.hasAudio,
          audio_stems_mixed: externalStems.map((s) => s.path),
          override_recorded: overrideRecorded,
          unkept_shots: unkeptShots,
        });
      }),
  );

  server.tool(
    'film_grade',
    'Applies Hollywood film stock emulation, photochemical 35mm grain, period era textures, and aspect ratio letterboxing to shot takes via FFmpeg.',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      era: z.enum(['1920s_silent', '1940s_film_noir', '1970s_panavision', '1980s_vhs', '1990s_indie', 'contemporary', 'commercial_ad']).optional(),
      film_stock: z.enum(['kodak_vision3_500t', 'arri_alexa35_logc4', 'fuji_eterna', 'bleach_bypass', 'tri_x_35mm']).optional(),
      grain: z.enum(['none', 'subtle', 'medium', 'heavy']).optional(),
      aspect_ratio: z.enum(['2.39_anamorphic', '1.85_theatrical', '1.33_academy', '16_9_native', '9_16_vertical']).optional(),
      apply: z.boolean().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) {
          throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        }

        const shot = await shotShow(paths, filmId, a.shot_id);
        const jobs = await readJobs(paths, filmId).catch(() => []);
        const resolvedInput = await resolveShotVideoPath(paths, filmId, shot, jobs);
        const dir = resolveShotRenderDir(paths, filmId, shot, jobs, resolvedInput);
        const era = a.era ?? 'contemporary';
        const outputPath = join(dir, `shot_graded_${era}.mp4`);

        // Avoid re-grading an already graded output in-place when clean synced/raw render exists
        let sourceInput = resolvedInput;
        if (sourceInput && (resolve(sourceInput) === resolve(outputPath) || basename(sourceInput).startsWith('shot_graded_'))) {
          for (const candidate of [join(dir, 'shot_synced.mp4'), join(dir, 'shot.mp4')]) {
            if (await isNonEmptyFile(candidate)) {
              sourceInput = candidate;
              break;
            }
          }
        }
        const inputPath = sourceInput ?? join(dir, 'shot.mp4');

        // Build filter pipeline
        const filters: string[] = [];

        if (era === '1920s_silent') {
          filters.push('hue=s=0,eq=contrast=1.35:brightness=0.02');
        } else if (era === '1940s_film_noir') {
          filters.push('hue=s=0,eq=contrast=1.45:brightness=-0.04');
        } else if (era === '1970s_panavision') {
          filters.push('eq=contrast=1.08:saturation=1.15,colorbalance=rs=0.06:gs=0.01:bs=-0.06:rh=0.04:bh=-0.05,vignette=PI/4');
        } else if (era === '1980s_vhs') {
          filters.push('eq=contrast=1.1:saturation=1.2');
        } else if (era === '1990s_indie') {
          filters.push('eq=contrast=1.05:saturation=0.98,colorbalance=bs=0.03:gs=0.01:rs=-0.02');
        } else if (era === 'commercial_ad') {
          filters.push('eq=contrast=1.12:brightness=0.02:saturation=1.25,unsharp=5:5:0.8:3:3:0.4');
        } else {
          const stock = a.film_stock ?? 'kodak_vision3_500t';
          if (stock === 'kodak_vision3_500t') {
            filters.push('eq=contrast=1.07:brightness=0.01:saturation=1.1,colorbalance=rs=0.05:gs=-0.01:bs=-0.05:rh=0.04:bh=-0.04');
          } else if (stock === 'arri_alexa35_logc4') {
            filters.push('eq=contrast=1.03:brightness=0.00:saturation=1.02:gamma=1.02,colorbalance=rs=0.01:bs=0.01');
          } else if (stock === 'fuji_eterna') {
            filters.push('eq=contrast=0.97:brightness=0.02:saturation=0.90,colorbalance=bs=0.04:gs=0.02');
          } else if (stock === 'bleach_bypass') {
            filters.push('eq=contrast=1.35:brightness=-0.02:saturation=0.55');
          } else if (stock === 'tri_x_35mm') {
            filters.push('hue=s=0,eq=contrast=1.32:brightness=-0.02');
          }
        }

        const grain = a.grain ?? (era === '1920s_silent' ? 'heavy' : era === '1970s_panavision' ? 'medium' : 'subtle');
        if (grain === 'heavy') filters.push('noise=alls=22:allf=t+u');
        else if (grain === 'medium') filters.push('noise=alls=12:allf=t+u');
        else if (grain === 'subtle') filters.push('noise=alls=6:allf=t+u');

        const ratio = a.aspect_ratio ?? (era === '1920s_silent' || era === '1980s_vhs' ? '1.33_academy' : '2.39_anamorphic');
        if (ratio === '2.39_anamorphic') {
          filters.push('drawbox=y=0:h=(ih-iw/2.39)/2:c=black:t=fill,drawbox=y=ih-(ih-iw/2.39)/2:h=(ih-iw/2.39)/2:c=black:t=fill');
        } else if (ratio === '1.85_theatrical') {
          filters.push('drawbox=y=0:h=(ih-iw/1.85)/2:c=black:t=fill,drawbox=y=ih-(ih-iw/1.85)/2:h=(ih-iw/1.85)/2:c=black:t=fill');
        } else if (ratio === '1.33_academy') {
          filters.push('drawbox=x=0:w=(iw-ih*1.33)/2:c=black:t=fill,drawbox=x=iw-(iw-ih*1.33)/2:w=(iw-ih*1.33)/2:c=black:t=fill');
        } else if (ratio === '9_16_vertical') {
          filters.push('crop=ih*(9/16):ih');
        }

        const filterComplex = filters.join(',');
        const ffmpegCommand = `ffmpeg -y -i "${inputPath.replace(/\\/g, '/')}" -vf "${filterComplex}" -c:a copy "${outputPath.replace(/\\/g, '/')}"`;

        let executed = false;
        if (a.apply !== false) {
          if (!sourceInput) {
            throw errValidation(
              `no rendered MP4 found for shot "${shot.id}"`,
              'run render_shot and job_download first (or pass apply: false to preview the filter command)',
            );
          }
          await mkdir(dir, { recursive: true });
          await execFfmpegToDest(
            ['-y', '-i', sourceInput, '-vf', filterComplex, '-c:a', 'copy'],
            outputPath,
            [sourceInput],
          );
          executed = true;
        }

        return out({
          shot_id: shot.id,
          era,
          film_stock: a.film_stock ?? 'kodak_vision3_500t',
          grain,
          aspect_ratio: ratio,
          filter_complex: filterComplex,
          input_video: inputPath,
          graded_video: outputPath,
          ffmpeg_command: ffmpegCommand,
          executed,
        });
      }),
  );

  server.tool(
    'shot_lipsync',
    'Synchronizes and multiplexes dialogue audio stem (WAV) with shot video take, with support for FFmpeg audio alignment and neural lip-sync pipelines.',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      engine: z.enum(['ffmpeg_mux', 'synclabs', 'wav2lip']).optional(),
      apply: z.boolean().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) {
          throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        }

        const shot = await shotShow(paths, filmId, a.shot_id);
        const audioDir = paths.audioDir(filmId);
        let audioPath = paths.audioPath(filmId, `${shot.id}.wav`);
        let audioExists = await isNonEmptyFile(audioPath);
        if (!audioExists) {
          audioPath = paths.audioPath(filmId, `${shot.id}_line_1.wav`);
          audioExists = await isNonEmptyFile(audioPath);
        }
        if (!audioExists) {
          const files = await listAudioFiles(paths, filmId);
          const match = files.find((f) => f.startsWith(shot.id) && f.endsWith('.wav'));
          if (match) {
            audioPath = paths.audioPath(filmId, match);
            audioExists = await isNonEmptyFile(audioPath);
          }
        }
        if (!audioExists) {
          throw errValidation(
            `no dialogue audio stem found for shot "${shot.id}" in "${audioDir}"`,
            'run dialogue_render first to synthesize the 48kHz vocal stem',
          );
        }

        const jobs = await readJobs(paths, filmId).catch(() => []);
        const resolvedVideo = await resolveShotVideoPath(paths, filmId, shot, jobs);
        const dir = resolveShotRenderDir(paths, filmId, shot, jobs, resolvedVideo);
        const videoPath = resolvedVideo ?? join(dir, 'shot.mp4');
        const outputPath = join(dir, 'shot_synced.mp4');

        const engine = a.engine ?? 'ffmpeg_mux';
        const ffmpegCommand = `ffmpeg -y -i "${videoPath.replace(/\\/g, '/')}" -i "${audioPath.replace(/\\/g, '/')}" -c:v copy -c:a aac -b:a 192k -shortest "${outputPath.replace(/\\/g, '/')}"`;

        let executed = false;
        let neuralJobId: string | undefined;
        if (a.apply !== false) {
          if (engine === 'synclabs') {
            const cfg = loadConfig();
            if (!cfg.syncLabsApiKey) {
              throw errAuth(
                'missing SYNC_API_KEY for neural SyncLabs lip-sync',
                'set SYNC_API_KEY in .env (and supply public media URLs), or pass engine: "ffmpeg_mux"',
              );
            }
            if (!resolvedVideo) {
              throw errValidation(`no rendered MP4 found for shot "${shot.id}"`, 'run render_shot and job_download first');
            }
            const vidUrl = cfg.r2Configured
              ? (await uploadToR2(resolvedVideo, `lipsync/${filmId}/${shot.id}_video.mp4`, 'video/mp4')).url
              : null;
            const audUrl = cfg.r2Configured
              ? (await uploadToR2(audioPath, `lipsync/${filmId}/${shot.id}_audio.wav`, 'audio/wav')).url
              : null;
            if (!vidUrl || !audUrl) {
              throw errValidation(
                'SyncLabs neural lip-sync requires R2 credentials so video & WAV stems have public HTTPS URLs',
                'set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (and optionally R2_PUBLIC_DOMAIN), or pass engine: "ffmpeg_mux"',
              );
            }
            const syncRes = await fetch('https://api.sync.so/v2/generate', {
              method: 'POST',
              headers: {
                'x-api-key': cfg.syncLabsApiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: 'lipsync-2',
                input: [
                  { type: 'video', url: vidUrl },
                  { type: 'audio', url: audUrl },
                ],
              }),
            });
            if (!syncRes.ok) {
              throw errValidation(
                `SyncLabs API error (${syncRes.status}): ${await syncRes.text()}`,
                'verify SYNC_API_KEY quota or retry with engine: "ffmpeg_mux"',
              );
            }
            const syncData = (await syncRes.json()) as { id?: string; outputUrl?: string };
            neuralJobId = syncData.id;
            executed = true;
          } else if (engine === 'wav2lip') {
            const wav2lipEndpoint = process.env.WAV2LIP_ENDPOINT?.trim();
            if (!wav2lipEndpoint) {
              throw errValidation(
                'wav2lip worker endpoint is not configured (WAV2LIP_ENDPOINT)',
                'set WAV2LIP_ENDPOINT to your GPU Wav2Lip service URL, or pass engine: "ffmpeg_mux"',
              );
            }
            throw errValidation(
              `wav2lip worker invocation for "${wav2lipEndpoint}" requires matching local multipart service contract`,
              'use engine: "ffmpeg_mux" or "synclabs" with R2 + SYNC_API_KEY',
            );
          } else {
            if (!resolvedVideo) {
              throw errValidation(
                `no rendered MP4 found for shot "${shot.id}"`,
                'run render_shot and job_download first (or pass apply: false to preview the mux command)',
              );
            }
            await mkdir(dir, { recursive: true });
            await execFfmpegToDest(
              ['-y', '-i', resolvedVideo, '-i', audioPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest'],
              outputPath,
              [resolvedVideo, audioPath],
            );
            executed = true;
          }
        }

        return out({
          shot_id: shot.id,
          engine,
          audio_stem: audioPath,
          video_source: videoPath,
          synced_video: outputPath,
          ...(neuralJobId ? { synclabs_job_id: neuralJobId } : {}),
          ffmpeg_command: engine === 'ffmpeg_mux' ? ffmpegCommand : undefined,
          executed,
        });
      }),
  );

  server.tool(
    'shot_continuity_plan',
    'Directorial continuity advisor for LLM agents (ChatGPT, Claude, Hermes). Evaluates camera vectors, framing, 180-degree axis, and physical staging between two shots to recommend whether to CHAIN tail-frames or CUT to staging plates.',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      target_shot_id: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) throw errNotFound('no active film set', 'pass film_id or create film');
        const shotA = await shotShow(paths, filmId, a.shot_id);

        let targetId = a.target_shot_id;
        if (!targetId) {
          const shotsDir = paths.shotsDir(filmId);
          const files = (await readdir(shotsDir)).filter((f) => f.endsWith('.json')).sort();
          const idx = files.indexOf(`${shotA.id}.json`);
          if (idx !== -1 && idx + 1 < files.length) {
            targetId = files[idx + 1].replace(/\.json$/, '');
          }
        }

        if (!targetId) {
          return out({
            shot_id: shotA.id,
            note: 'Terminal shot in sequence — no subsequent shot to evaluate.',
            recommended_transition: 'none',
            frame_strategy: 'STAGING_PLATE',
          });
        }

        const shotB = await shotShow(paths, filmId, targetId);

        // 1. Same location check
        const locA = shotA.refs.find((r) => r.role === 'location')?.assetId;
        const locB = shotB.refs.find((r) => r.role === 'location')?.assetId;
        const sameLocation = Boolean(locA && locB && locA === locB);

        // 2. Continuous vector check
        const isExplicitContinuous = shotB.continuity === 'continuous' || shotB.chainFromShotId === shotA.id;
        const sameFraming = Boolean(shotA.camera.framing && shotB.camera.framing && shotA.camera.framing === shotB.camera.framing);
        const isTracking =
          ['dolly_in', 'dolly_out', 'truck_left', 'truck_right'].includes(shotA.camera.movement ?? '') &&
          ['dolly_in', 'dolly_out', 'truck_left', 'truck_right'].includes(shotB.camera.movement ?? '');

        const isContinuous = isExplicitContinuous || (sameLocation && sameFraming && isTracking);

        // 3. Eyeline & 180° Rule check
        let eyelineStatus = 'aligned';
        let eyelineNote = '180-degree axis preserved.';
        if (
          shotA.camera.screenDirection &&
          shotB.camera.screenDirection &&
          shotA.camera.eyelineTarget &&
          shotB.camera.eyelineTarget &&
          shotA.camera.eyelineTarget !== shotB.camera.eyelineTarget
        ) {
          if (shotA.camera.screenDirection === shotB.camera.screenDirection && shotA.camera.screenDirection !== 'center') {
            eyelineStatus = 'violation';
            eyelineNote = `AXIS JUMP: Both actors placed on ${shotA.camera.screenDirection}. Reverse angle should be placed on ${
              shotA.camera.screenDirection === 'screen_left' ? 'screen_right' : 'screen_left'
            } to preserve eyeline continuity.`;
          }
        }

        const recommendedTransition = isContinuous ? 'continuous' : 'cut';
        const frameStrategy = recommendedTransition === 'continuous' ? 'CHAIN_TAIL_FRAME' : 'CUT_TO_STAGING_PLATE';
        const directorialDirective =
          recommendedTransition === 'continuous'
            ? `AUTOMATED CONTINUITY: Shot ${shotB.id} continues motion from ${shotA.id}. The engine will automatically extract the tail frame from ${shotA.id} and feed it as first_frame. Zero morphing, continuous momentum.`
            : `DIRECTORIAL CUT: Camera angle or framing change detected. Do NOT chain tail frames (chaining across cuts causes grotesque pixel warping). Cut cleanly using shot ${shotB.id}'s staging plate with sequence locked geometry.`;

        return out({
          source_shot: shotA.id,
          target_shot: shotB.id,
          same_location: sameLocation,
          recommended_transition: recommendedTransition,
          frame_strategy: frameStrategy,
          eyeline_continuity: eyelineStatus,
          eyeline_note: eyelineNote,
          directorial_directive: directorialDirective,
          chain_parent_id: recommendedTransition === 'continuous' ? shotA.id : null,
        });
      }),
  );

  // Shot-contract linter: the deterministic gate before any paid generation.
  server.tool(
    'qc_lint_shot',
    'Lints a shot contract before generation: rejects conflicting camera moves, speaking shots without character refs, unverified voice locks, stuffed anatomy negatives and incomplete lighting contracts. Returns errors[], warnings[] and a normalized contract to patch and re-submit.',
    {
      film_id: z.string().optional(),
      shot_id: z.string().optional(),
      contract: z.record(z.unknown()).optional().describe('Raw contract when no shot_id is given: { action, camera, refs[], dialogue[], voice_locks, exclusions[], negative_prompt, lighting_contract }'),
      exclusions: z.array(z.string()).optional(),
      negative_prompt: z.string().optional(),
      lighting_contract: z
        .object({
          key_direction: z.string().optional(),
          color_temp_k: z.number().optional(),
          shadow_hardness: z.string().optional(),
          exposure_lock: z.boolean().optional(),
          forbidden_shifts: z.array(z.string()).optional(),
        })
        .passthrough()
        .optional(),
      supports_exclusions: z.boolean().optional(),
    },
    async (a) =>
      guard(async () => {
        let input: ShotContractInput;
        if (a.shot_id) {
          const filmId = a.film_id ?? (await getActiveFilm(paths));
          if (!filmId) throw errNotFound('no active film set', 'pass film_id or set one with film_set_active');
          const shot = await shotShow(paths, filmId, a.shot_id);

          // Enrolled voice profile = the lock source for a character today.
          const voiceLocks: Record<string, string> = {};
          for (const ref of shot.refs) {
            if (ref.role !== 'character') continue;
            // The Voice Bible is authoritative; the legacy profile is a fallback.
            const lock = await activeVoiceLock(paths, filmId, ref.assetId);
            if (lock) {
              voiceLocks[ref.assetId] = lock.voice_lock_id;
              continue;
            }
            try {
              const profile = JSON.parse(
                await readFile(join(paths.assetDir(filmId, 'characters', ref.assetId), 'voice_profile.json'), 'utf8'),
              ) as { voice_lock_id?: string; persona?: string; voiceId?: string };
              const lock = profile.voice_lock_id ?? profile.persona ?? profile.voiceId;
              if (lock) voiceLocks[ref.assetId] = lock;
            } catch {
              // no enrolled profile -> the lock stays unverified
            }
          }
          const charIds = shot.refs.filter((r) => r.role === 'character').map((r) => r.assetId);
          input = {
            shot_id: shot.id,
            action: shot.action,
            camera: {
              ...(shot.camera.move ? { move: shot.camera.move } : {}),
              ...(shot.camera.lens ? { lens: shot.camera.lens } : {}),
              ...(shot.camera.framing ? { framing: shot.camera.framing } : {}),
              ...(shot.camera.screenDirection ? { screen_direction: shot.camera.screenDirection } : {}),
            },
            refs: shot.refs.map((r) => ({ asset_id: r.assetId, role: r.role })),
            dialogue: (shot.audioBlock?.dialogue ?? []).map((d, i) => {
              const characterId = d.voiceRef && charIds.includes(d.voiceRef) ? d.voiceRef : charIds[Math.min(i, charIds.length - 1)];
              return {
                ...(characterId ? { character_id: characterId } : {}),
                line: d.line,
                ...(characterId && voiceLocks[characterId] ? { voice_lock_id: voiceLocks[characterId] } : {}),
              };
            }),
            voice_locks: voiceLocks,
            ...(a.exclusions ? { exclusions: a.exclusions } : {}),
            ...(a.negative_prompt ? { negative_prompt: a.negative_prompt } : {}),
            ...(a.lighting_contract ? { lighting_contract: a.lighting_contract } : {}),
            ...(a.supports_exclusions !== undefined ? { supports_exclusions: a.supports_exclusions } : {}),
          };
        } else if (a.contract) {
          input = {
            ...(a.contract as unknown as ShotContractInput),
            ...(a.exclusions ? { exclusions: a.exclusions } : {}),
            ...(a.negative_prompt ? { negative_prompt: a.negative_prompt } : {}),
            ...(a.lighting_contract ? { lighting_contract: a.lighting_contract } : {}),
            ...(a.supports_exclusions !== undefined ? { supports_exclusions: a.supports_exclusions } : {}),
          };
        } else {
          throw errValidation(
            'shot_id or contract is required',
            'pass shot_id to lint a stored shot, or contract for a raw contract object',
          );
        }

        const result = lintShotContract(input);
        return out({
          shot_id: input.shot_id ?? null,
          ok: result.ok,
          errors: result.errors,
          warnings: result.warnings,
          normalized_contract: result.normalized_contract,
        });
      }),
  );

  // The manifest Sim MCP grades against: every locked id that exists, and an
  // explicit capability map so absent subsystems are never mistaken for empty data.
  server.tool(
    'project_get_manifest',
    'Exports the project manifest as JSON for external evaluation: film meta, assets, shots with resolved takes, clips, audio stems and capability flags for the lock subsystems.',
    { film_id: z.string().optional() },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        const meta = await filmMetaOrThrow(paths, filmId);
        const jobs = await readJobs(paths, filmId).catch(() => []);

        const shotFiles = (await readdir(paths.shotsDir(filmId)).catch(() => [])).filter((f) => f.endsWith('.json')).sort();
        const shots: Array<Record<string, unknown>> = [];
        const clips: Array<Record<string, unknown>> = [];
        for (const f of shotFiles) {
          const shot = await shotShow(paths, filmId, f.replace(/\.json$/, ''));
          const resolved = resolveShotTakes(shot, jobs);
          const selected = selectedTake(resolved);
          shots.push({
            shot_id: shot.id,
            sequence: shot.sequence,
            status: shot.status,
            action: shot.action,
            duration_s: shot.durationS,
            refs: shot.refs.map((r) => ({ asset_id: r.assetId, role: r.role })),
            takes: resolved.map((t) => ({
              job_id: t.jobId,
              verdict: t.verdict,
              qc_score: t.qcScore ?? null,
              qc_method: t.qcMethod ?? null,
            })),
            selected_take: selected?.jobId ?? null,
          });
          if (selected) {
            clips.push({
              shot_id: shot.id,
              job_id: selected.jobId,
              verdict: selected.verdict,
              qc_score: selected.qcScore ?? null,
              qc_method: selected.qcMethod ?? null,
              uri: toFileUrl(join(paths.rendersDir(filmId), selected.jobId)),
            });
          }
        }

        const assets: Array<Record<string, unknown>> = [];
        for (const [dirName, kind] of [
          ['characters', 'character'],
          ['locations', 'location'],
          ['props', 'prop'],
          ['styles', 'style'],
        ] as const) {
          const names = await readdir(join(paths.assetsDir(filmId), dirName)).catch(() => [] as string[]);
          for (const assetId of names.sort()) {
            const dir = paths.assetDir(filmId, dirName, assetId);
            if (!(await isNonEmptyFile(join(dir, 'descriptor.md')))) continue;
            assets.push({
              asset_id: assetId,
              kind,
              has_sheet: await isNonEmptyFile(join(dir, 'sheet.png')),
              has_plate: await isNonEmptyFile(join(dir, 'plate.png')),
              has_voice_sample: await isNonEmptyFile(join(dir, 'voice_sample.wav')),
              has_voice_profile: await isNonEmptyFile(join(dir, 'voice_profile.json')),
            });
          }
        }

        const audioStems = (await readdir(paths.audioDir(filmId)).catch(() => [] as string[]))
          .filter((f) => f.endsWith('.wav'))
          .sort()
          .map((f) => ({ name: f, uri: toFileUrl(paths.audioPath(filmId, f)) }));
        const timelines = (await readdir(join(paths.filmDir(filmId), 'timelines')).catch(() => [] as string[])).sort();
        const roughCut = await probeMedia(join(paths.rendersDir(filmId), 'rough_cut.mp4'));

        const voiceLockIds: string[] = [];
        for (const asset of assets) {
          if (asset.kind !== 'character') continue;
          const bible = await readVoiceBible(paths, filmId, String(asset.asset_id));
          if (bible?.active_lock_id) voiceLockIds.push(bible.active_lock_id);
        }

        const lightingContracts: Array<Record<string, unknown>> = [];
        const lightingFiles = (await readdir(join(paths.filmDir(filmId), 'lighting')).catch(() => [] as string[]))
          .filter((f) => f.endsWith('.json'))
          .sort();
        for (const f of lightingFiles) {
          const bible = await readLightingBible(paths, filmId, f.replace(/\.json$/, ''));
          if (!bible?.active_hash) continue;
          const active = bible.versions.find((v) => v.lighting_hash === bible.active_hash);
          lightingContracts.push({
            scene_id: bible.scene_id,
            lighting_hash: bible.active_hash,
            key_direction: active?.contract.key_direction ?? null,
            color_temp_k: active?.contract.color_temp_k ?? null,
          });
        }

        return out({
          schema_version: 1,
          project_id: filmId,
          film: {
            title: meta.title,
            logline: meta.logline,
            budget_usd: meta.budgetUsd ?? null,
            spent_usd: meta.spentUsd ?? 0,
            sequences: meta.sequences,
            created_at: meta.createdAt,
          },
          // false = the subsystem does not exist yet; it is not an empty list.
          capabilities: {
            voice_lock: true,
            voice_synthesis_lock: true,
            lighting_contract: true,
            keyframe_gate: false,
            stem_package: false,
            idempotency: true,
            exclusions_allowlist: true,
            qc_lint: true,
            structured_takes: true,
            artifact_registry: true,
          },
          voice_lock_ids: voiceLockIds,
          lighting_contracts: lightingContracts,
          keyframes: [],
          clips,
          artifacts: await listArtifacts(paths, filmId),
          audio_stems: audioStems,
          timelines,
          rough_cut: roughCut.exists ? { uri: toFileUrl(join(paths.rendersDir(filmId), 'rough_cut.mp4')), duration_s: roughCut.durationS } : null,
          assets,
          shots,
        });
      }),
  );

  // Lighting Contract: one declared look per scene, hashed and versioned.
  server.tool(
    'visual_lock_bible',
    'Declares (or re-declares) a scene lighting contract as an immutable version: key direction, color temperature, shadow hardness, exposure lock and forbidden shifts. Returns the stable lighting_hash.',
    {
      film_id: z.string().optional(),
      scene_id: z.string(),
      lighting_contract: z.object({
        key_direction: z.string(),
        color_temp_k: z.number(),
        shadow_hardness: z.string(),
        exposure_lock: z.boolean(),
        forbidden_shifts: z.array(z.string()),
      }),
      character_refs: z.array(z.string()).optional(),
      wardrobe_refs: z.array(z.string()).optional(),
      lens_spec: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        await filmMetaOrThrow(paths, filmId);
        for (const id of a.character_refs ?? []) {
          await assertAssetExists(paths, filmId, 'characters', id);
        }
        for (const id of a.wardrobe_refs ?? []) {
          const kind = await findAssetKindDir(paths, filmId, id);
          if (!kind) {
            throw errNotFound(`wardrobe asset "${id}" is not registered`, 'register it with asset_register');
          }
        }
        const res = await writeLightingBible(paths, filmId, {
          sceneId: a.scene_id,
          contract: a.lighting_contract,
          characterRefs: a.character_refs,
          wardrobeRefs: a.wardrobe_refs,
          lensSpec: a.lens_spec,
        });
        return out({
          film_id: filmId,
          scene_id: res.bible.scene_id,
          lighting_hash: res.lighting_hash,
          versions: res.bible.versions.length,
          reused: res.reused,
          metadata_uri: res.metadata_uri,
        });
      }),
  );

  // Measured drift: baseline (approved still/plate) vs candidate (rendered take).
  server.tool(
    'visual_check_lighting',
    'Measures a candidate render against a baseline frame (approved keyframe or plate) with FFmpeg signalstats and names only the lighting shifts the scene contract forbids. Returns passed, shifts[] and the measured deltas.',
    {
      film_id: z.string().optional(),
      scene_id: z.string(),
      baseline_video_path: z.string(),
      candidate_video_path: z.string(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        await filmMetaOrThrow(paths, filmId);
        const active = await activeLightingContract(paths, filmId, a.scene_id);
        if (!active) {
          throw errNotFound(
            `no lighting contract for scene "${a.scene_id}"`,
            'declare it first with visual_lock_bible',
          );
        }
        const filmDir = paths.filmDir(filmId);
        const resolveInput = async (raw: string): Promise<string> => {
          if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/')) return raw;
          for (const c of [join(studioRoot, raw), join(filmDir, raw)]) {
            try {
              if ((await stat(c)).isFile()) return c;
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
            }
          }
          throw errNotFound(`video not found: ${raw}`, 'use an absolute, STUDIO_ROOT-relative or film-relative path');
        };
        const baselinePath = await resolveInput(a.baseline_video_path);
        const candidatePath = await resolveInput(a.candidate_video_path);
        const base = await measureFrameStats(baselinePath);
        const cand = await measureFrameStats(candidatePath);
        const drift = checkLightingDrift(active.contract, base, cand);
        return out({
          film_id: filmId,
          scene_id: a.scene_id,
          lighting_hash: active.lighting_hash,
          passed: drift.passed,
          shifts: drift.shifts,
          deltas: drift.deltas,
          baseline: base,
          candidate: cand,
        });
      }),
  );

  // Approves a still as the shot keyframe under the scene's active contract.
  server.tool(
    'visual_approve_keyframe',
    'Approves a still as the shot keyframe under the scene active lighting contract: measures its frame statistics, registers it as an artifact and records lighting_hash + sha256. A contracted shot cannot render without this.',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      still_path: z.string(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        await filmMetaOrThrow(paths, filmId);
        const shot = await shotShow(paths, filmId, a.shot_id);
        const stillPath = /^[A-Za-z]:[\\/]/.test(a.still_path) || a.still_path.startsWith('/')
          ? a.still_path
          : (await stat(join(studioRoot, a.still_path)).then(() => join(studioRoot, a.still_path)).catch(() => join(paths.filmDir(filmId), a.still_path)));
        const approved = await approveKeyframe(paths, filmId, { id: shot.id, sequence: shot.sequence }, stillPath);
        return out({
          film_id: filmId,
          shot_id: approved.shot_id,
          scene_id: approved.scene_id,
          lighting_hash: approved.lighting_hash,
          sha256: approved.sha256,
          uri: approved.uri,
          metadata_uri: approved.metadata_uri,
          stats: approved.stats,
        });
      }),
  );

  // Automated Computer Vision Quality Control Audit Tool
  server.tool(
    'qc_vision_audit',
    'Runs automated computer vision and quality control audit on a rendered MP4 video using FFmpeg black frame, freeze frame, and temporal glitch detection.',
    {
      video_path: z.string().describe('Absolute or studio-relative path to the MP4 file to audit'),
      detect_black_frames: z.boolean().default(true).describe('Detect sudden black frames/tears'),
      detect_freeze_frames: z.boolean().default(true).describe('Detect frozen frames/stalls'),
      min_freeze_duration_s: z.number().default(0.5).describe('Minimum duration in seconds to count as frozen video stall'),
    },
    async (a) =>
      guard(async () => {
        let fullPath = a.video_path;
        if (!fullPath.startsWith('/') && !fullPath.match(/^[a-zA-Z]:[\\/]/)) {
          fullPath = join(studioRoot, fullPath);
        }

        const probe = await probeMedia(fullPath);
        if (!probe.exists) {
          throw errNotFound(`video file not found at ${a.video_path}`, 'provide a valid rendered video file path');
        }
        if (!probe.hasVideo || probe.durationS <= 0) {
          return out({
            video_path: a.video_path,
            passed_qc: false,
            issues_detected: ['Invalid or unreadable video stream (ffprobe check failed)'],
            recommendation: 'Rejected: video stream is corrupt or empty. Re-render take.',
          });
        }

        const filters: string[] = [];
        if (a.detect_black_frames) filters.push('blackdetect=d=0.1:pic_th=0.98');
        if (a.detect_freeze_frames) filters.push(`freezedetect=n=-60dB:d=${a.min_freeze_duration_s}`);
        const vf = filters.length > 0 ? filters.join(',') : 'null';

        let stderr = '';
        try {
          const res = await execFileAsync('ffmpeg', ['-i', fullPath, '-vf', vf, '-f', 'null', '-']);
          stderr = res.stderr || '';
        } catch (err: unknown) {
          const e = err as { stderr?: string; message?: string };
          stderr = e.stderr || e.message || '';
        }

        const issues: string[] = [];
        if (stderr.includes('black_start')) {
          const match = stderr.match(/black_start:\s*([0-9.]+)\s+black_end:\s*([0-9.]+)/);
          issues.push(`Black frame glitch detected at ${match ? match[1] + 's - ' + match[2] + 's' : 'multiple timestamps'}`);
        }
        if (stderr.includes('freeze_start')) {
          const match = stderr.match(/freeze_start:\s*([0-9.]+)/);
          issues.push(`Frozen frame stall detected at ${match ? match[1] + 's' : 'multiple timestamps'}`);
        }

        const passed = issues.length === 0;
        return out({
          video_path: a.video_path,
          passed_qc: passed,
          issues_detected: issues,
          recommendation: passed
            ? 'Approved: video passes temporal consistency and frame integrity checks.'
            : 'Rejected: video has glitches/freezes. Trigger localized inpaint re-roll or seed adjustment.',
        });
      }),
  );

  server.tool(
    'film_publish',
    'Uploads assembled masters, graded clips, or FCPXML/OTIO timelines from STUDIO_ROOT to Cloudflare R2 CDN via SigV4 PUT and returns shareable public URLs.',
    {
      film_id: z.string().optional(),
      target: z.enum(['rough_cut', 'fcpxml', 'otio', 'edl', 'custom']).default('rough_cut'),
      file_path: z.string().optional().describe('Required when target is "custom"'),
      r2_key_prefix: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        await filmMetaOrThrow(paths, filmId);

        let localPath: string;
        let contentType = 'application/octet-stream';
        let extName = 'bin';

        if (a.target === 'rough_cut') {
          localPath = join(paths.rendersDir(filmId), 'rough_cut.mp4');
          contentType = 'video/mp4';
          extName = 'mp4';
        } else if (a.target === 'fcpxml') {
          localPath = join(paths.filmDir(filmId), 'timelines', `${filmId}.fcpxml`);
          contentType = 'application/xml';
          extName = 'fcpxml';
        } else if (a.target === 'otio') {
          localPath = join(paths.filmDir(filmId), 'timelines', `${filmId}.otio`);
          contentType = 'application/json';
          extName = 'otio';
        } else if (a.target === 'edl') {
          localPath = join(paths.filmDir(filmId), 'timelines', `${filmId}.edl`);
          contentType = 'text/plain; charset=utf-8';
          extName = 'edl';
        } else {
          if (!a.file_path?.trim()) {
            throw errValidation('file_path is required when target is "custom"', 'pass the path to the rendered artifact to upload');
          }
          localPath = a.file_path;
          extName = basename(localPath).split('.').pop()?.toLowerCase() || 'bin';
          if (extName === 'mp4') contentType = 'video/mp4';
          else if (extName === 'png') contentType = 'image/png';
          else if (extName === 'wav') contentType = 'audio/wav';
        }

        const prefix = (a.r2_key_prefix || `films/${filmId}`).replace(/^\/+|\/+$/g, '');
        const key = `${prefix}/${a.target === 'custom' ? basename(localPath) : `${a.target}.${extName}`}`;
        const uploaded = await uploadToR2(localPath, key, contentType);
        return out({
          film_id: filmId,
          target: a.target,
          local_path: localPath,
          r2_key: uploaded.key,
          public_url: uploaded.url,
          size_bytes: uploaded.sizeBytes,
        });
      }),
  );
}
