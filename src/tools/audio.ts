// src/tools/audio.ts — M4 Audio Tools: dialogue synthesis/import, diegetic acoustic matching, soundscapes, and score mastering.
import { z } from 'zod';
import { mkdir, writeFile, stat, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join, isAbsolute, extname, dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { loadConfig } from '../config.js';
import { studioPaths, type StudioPaths } from '../store/paths.js';
import { initStudio, getActiveFilm } from '../store/studio.js';
import { shotShow } from '../store/shot.js';
import { appendLine } from '../store/fs.js';
import { ensureBudget, recordSpend } from '../budget.js';
import { serializeFilmSubmission } from './billed.js';
import { errNotFound, errValidation } from '../errors.js';
import { GoogleAudioLane, ElevenLabsAudioLane, type AudioLane } from '../lanes/audio.js';
import { GeminiTTSLane } from '../lanes/gemini_tts.js';
import { VertexTtsLane } from '../lanes/vertex_tts.js';
import { LyriaMusicLane } from '../lanes/lyria.js';
import { getSharedBridgeQueue } from '../bridge/web_bridge_server.js';
import { probeMedia, type MediaProbeResult } from '../qa/critic.js';
import { guard, out } from './registry.js';
import { buildTableReadPlan } from '../dialogue/table_read.js';
import type { DialogueDNA } from '../store/dialogue_dna.js';
import { resolveCriticAuth } from '../qa/auth.js';
import {
  alignScriptToAudio,
  buildSrt,
  computeWer,
  detectSpeechSegments,
  tokenizeScript,
  transcribeAudioWithGemini,
  wordsToText,
} from '../qa/asr.js';
import { generateKineticAssSubtitles } from '../clipping/pipeline.js';
import type { TimedWord } from '../motion/spring_compositor.js';
import { enrollVoice, lockForSynthesis, readVoiceBible, verifyVoiceAsset } from '../store/voice_bible.js';
import { registerArtifact } from '../store/artifacts.js';
import { assertAssetExists } from '../store/asset.js';
import { assertId } from '../store/film.js';
import { listAudioFiles, resolveShotAudioStems } from '../store/stems.js';

const execFileAsync = promisify(execFile);

const SUPPORTED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.webm', '.m4a', '.flac']);
const MIN_ACTIVE_PEAK_DB = -75;

type ScoreState = 'felt_whisper' | 'creeping_dread' | 'epic_swell' | 'vacuum_silence';

interface ShotScoreArrangement {
  shot_id: string;
  duration_s: number;
  state: ScoreState;
  active_stems: string[];
  volume_envelope_db: number;
  filter: string;
}

interface AmbientLayerRule {
  keywords: RegExp;
  noiseColor: 'pink' | 'brown' | 'white';
  amplitude: number;
  filterChain: string;
}

const AMBIENT_LAYER_RULES: AmbientLayerRule[] = [
  {
    keywords: /wind|blizzard|gale|breeze|gust|storm|howl/i,
    noiseColor: 'pink',
    amplitude: 0.35,
    filterChain: 'bandpass=f=420:t=q:w=1.8,tremolo=f=0.35:d=0.65,aecho=0.8:0.7:120:0.3',
  },
  {
    keywords: /fire|hearth|flame|crackle|ember|forge|torch/i,
    noiseColor: 'brown',
    amplitude: 0.4,
    filterChain: 'lowpass=f=480,tremolo=f=6.5:d=0.75,highpass=f=60',
  },
  {
    keywords: /cavern|cave|hall|stone|tunnel|cathedral|echo|crypt|ruin/i,
    noiseColor: 'brown',
    amplitude: 0.3,
    filterChain: 'lowpass=f=850,aecho=0.85:0.88:90|180:0.45|0.3',
  },
  {
    keywords: /rain|water|river|ocean|stream|wave|surf|waterfall/i,
    noiseColor: 'white',
    amplitude: 0.25,
    filterChain: 'bandpass=f=1200:t=q:w=0.9,tremolo=f=0.25:d=0.4,lowpass=f=4500',
  },
  {
    keywords: /forest|wood|creak|tree|leaf|leaves|night|snow/i,
    noiseColor: 'pink',
    amplitude: 0.28,
    filterChain: 'bandpass=f=900:t=q:w=1.3,tremolo=f=0.6:d=0.45',
  },
];

async function resolveFilmOrThrow(paths: StudioPaths, explicitFilmId?: string): Promise<string> {
  await initStudio(paths);
  const filmId = explicitFilmId ?? (await getActiveFilm(paths));
  if (!filmId) {
    throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
  }
  return filmId;
}

/**
 * Resolves an audio path (absolute, STUDIO_ROOT-relative, or film-relative) and verifies a supported extension.
 */
async function resolveAudioSourcePath(studioRoot: string, filmDir: string, rawPath: string): Promise<string> {
  const candidates = isAbsolute(rawPath) ? [rawPath] : [join(studioRoot, rawPath), join(filmDir, rawPath)];
  let foundPath: string | undefined;
  for (const candidate of candidates) {
    try {
      const st = await stat(candidate);
      if (st.isFile()) {
        foundPath = candidate;
        break;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  if (!foundPath) {
    throw errNotFound(
      `source audio not found: ${rawPath}`,
      'use an absolute path, a STUDIO_ROOT-relative path, or a film-relative path that exists',
    );
  }
  const ext = extname(foundPath).toLowerCase();
  if (!SUPPORTED_AUDIO_EXTS.has(ext)) {
    throw errValidation(
      `unsupported audio extension "${ext || rawPath}"`,
      'supported audio extensions: .wav, .mp3, .ogg, .webm, .m4a, .flac',
    );
  }
  return foundPath;
}

/**
 * Resolves an output path (absolute or film-relative) and creates its parent.
 */
async function resolveOutPath(filmDir: string, rawPath: string): Promise<string> {
  const resolved = isAbsolute(rawPath) ? rawPath : join(filmDir, rawPath);
  await mkdir(dirname(resolved), { recursive: true });
  return resolved;
}

/**
 * Resolves any studio file (absolute, STUDIO_ROOT-relative, or film-relative).
 */
async function resolveStudioFile(studioRoot: string, filmDir: string, rawPath: string): Promise<string> {
  const candidates = isAbsolute(rawPath) ? [rawPath] : [join(studioRoot, rawPath), join(filmDir, rawPath)];
  for (const candidate of candidates) {
    try {
      if ((await stat(candidate)).isFile()) return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  throw errNotFound(
    `file not found: ${rawPath}`,
    'use an absolute path, a STUDIO_ROOT-relative path, or a film-relative path that exists',
  );
}

/**
 * Probes an audio file via ffprobe and throws VALIDATION if unreadable or missing a valid audio stream.
 */
async function requireValidAudioFile(filePath: string, label: string): Promise<MediaProbeResult> {
  const probe = await probeMedia(filePath);
  if (!probe.exists || probe.error || !probe.hasAudio || probe.durationS <= 0) {
    throw errValidation(
      `invalid or unreadable audio stream in "${label}"`,
      'provide a readable audio file containing a valid audio stream with duration > 0',
    );
  }
  return probe;
}

/**
 * Measures peak and mean loudness via FFmpeg volumedetect filter.
 */
async function detectAudioVolume(filePath: string): Promise<{ maxVolumeDb: number; meanVolumeDb: number }> {
  let stderr = '';
  try {
    const res = await execFileAsync(
      'ffmpeg',
      ['-nostdin', '-vn', '-i', filePath, '-af', 'volumedetect', '-f', 'null', '-'],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    stderr = res.stderr || '';
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    stderr = e.stderr || e.message || '';
  }

  const parseDb = (label: string): number => {
    const match = stderr.match(new RegExp(`${label}:\\s*([-+]?\\d+(?:\\.\\d+)?|-inf)\\s*dB`, 'i'));
    if (!match || match[1].toLowerCase() === '-inf') return -Infinity;
    const val = Number(match[1]);
    return Number.isFinite(val) ? val : -Infinity;
  };

  return {
    maxVolumeDb: parseDb('max_volume'),
    meanVolumeDb: parseDb('mean_volume'),
  };
}

export interface IngestAudioOptions {
  sourcePath: string;
  destPath: string;
  label?: string;
  normalizeLufs?: number;
}

export interface IngestAudioResult {
  audioPath: string;
  sampleRateHz: number;
  channels: number;
  durationS: number;
  maxVolumeDb: number;
  meanVolumeDb: number;
}

/**
 * Validates a captured audio file (supported extension, decodable stream, non-silent > -75 dB peak)
 * and atomically transcodes/normalizes it to 48kHz 16-bit mono PCM WAV at destPath.
 */
export async function ingestAndNormalizeAudio(opts: IngestAudioOptions): Promise<IngestAudioResult> {
  const targetLufs = opts.normalizeLufs ?? -16;
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5) {
    throw errValidation(
      'normalize_lufs must be between -70 and -5 LUFS',
      'omit normalize_lufs for -16 LUFS default or pass a value in [-70, -5]',
    );
  }
  const label = opts.label ?? basename(opts.sourcePath);
  const ext = extname(opts.sourcePath).toLowerCase();
  if (!SUPPORTED_AUDIO_EXTS.has(ext)) {
    throw errValidation(
      `unsupported audio extension "${ext || label}"`,
      'supported audio extensions: .wav, .mp3, .ogg, .webm, .m4a, .flac',
    );
  }
  await requireValidAudioFile(opts.sourcePath, label);

  const { maxVolumeDb, meanVolumeDb } = await detectAudioVolume(opts.sourcePath);
  if (!Number.isFinite(maxVolumeDb) || maxVolumeDb < MIN_ACTIVE_PEAK_DB) {
    throw errValidation(
      `source audio "${label}" is silent or below noise floor (max_volume: ${Number.isFinite(maxVolumeDb) ? `${maxVolumeDb} dB` : '-inf dB'})`,
      'capture non-silent speech (> -75 dB peak) and retry dialogue_import',
    );
  }

  const outProbe = await execFfmpegWavAtomic(
    [
      '-y', '-nostdin', '-i', opts.sourcePath, '-vn',
      '-af', `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11`,
      '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le',
    ],
    opts.destPath,
    1,
  );

  return {
    audioPath: opts.destPath,
    sampleRateHz: outProbe.audioSampleRate ?? 48000,
    channels: outProbe.audioChannels ?? 1,
    durationS: outProbe.durationS,
    maxVolumeDb,
    meanVolumeDb: Number.isFinite(meanVolumeDb) ? meanVolumeDb : maxVolumeDb,
  };
}

/**
 * Executes FFmpeg to a temporary WAV file, verifies 48kHz PCM audio via ffprobe, and atomically moves to destPath.
 */
async function execFfmpegWavAtomic(
  argsBeforeDest: string[],
  destPath: string,
  expectedChannels?: number,
): Promise<MediaProbeResult> {
  await mkdir(dirname(destPath), { recursive: true });
  const tmpDest = join(dirname(destPath), `.tmp_${randomBytes(4).toString('hex')}_${basename(destPath)}`);
  try {
    await execFileAsync('ffmpeg', [...argsBeforeDest, tmpDest], { maxBuffer: 32 * 1024 * 1024 });
    const probe = await probeMedia(tmpDest);
    if (
      !probe.exists
      || probe.error
      || !probe.hasAudio
      || probe.durationS <= 0
      || probe.audioSampleRate !== 48000
      || (expectedChannels !== undefined && probe.audioChannels !== expectedChannels)
    ) {
      throw errValidation(
        `transcoded WAV failed 48kHz verification (${basename(destPath)})`,
        'check source audio integrity and retry',
      );
    }
    await rename(tmpDest, destPath);
    return probe;
  } catch (err) {
    await rm(tmpDest, { force: true }).catch(() => {});
    if (err instanceof Error && err.name === 'StudioError') throw err;
    const msg = (err as { stderr?: string; message?: string }).stderr || (err as Error).message || String(err);
    throw errValidation(
      `ffmpeg audio processing failed: ${msg.slice(-400)}`,
      'verify ffmpeg is installed and input audio files are valid',
    );
  }
}

/**
 * Builds an FFmpeg filter_complex graph synthesizing textured ambient soundscapes matching sfx keywords.
 */
function buildSoundscapeFilterGraph(sfx: string, durationS: number): string {
  const durStr = durationS.toFixed(3);
  const matched = AMBIENT_LAYER_RULES.filter((r) => r.keywords.test(sfx)).slice(0, 3);
  const layers = matched.length > 0
    ? matched
    : [{
        keywords: /.*/,
        noiseColor: 'brown' as const,
        amplitude: 0.25,
        filterChain: 'lowpass=f=500,highpass=f=45',
      }];

  const parts: string[] = [];
  const labels: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const lbl = `[l${i}]`;
    parts.push(
      `anoisesrc=color=${layer.noiseColor}:amplitude=${layer.amplitude}:r=48000:d=${durStr},${layer.filterChain},atrim=0:${durStr},asetpts=PTS-STARTPTS${lbl}`,
    );
    labels.push(lbl);
  }

  const mixPrefix = layers.length > 1
    ? `${labels.join('')}amix=inputs=${layers.length}:duration=shortest:normalize=0,`
    : labels[0];
  parts.push(`${mixPrefix}aformat=sample_rates=48000:channel_layouts=stereo,loudnorm=I=-24:TP=-1.5:LRA=11[aout]`);
  return parts.join(';');
}

/**
 * Builds FFmpeg inputs and filter_complex mixing stems per shot tension state with EBU R128 mastering.
 */
function buildScoreFilterGraph(
  stemsDir: string,
  arrangements: ShotScoreArrangement[],
): { inputArgs: string[]; filterComplex: string } {
  const stemOrder: string[] = [];
  const stemUseCounts = new Map<string, number>();

  for (const shot of arrangements) {
    for (const stem of shot.active_stems) {
      if (!stemUseCounts.has(stem)) {
        stemOrder.push(stem);
        stemUseCounts.set(stem, 0);
      }
      stemUseCounts.set(stem, stemUseCounts.get(stem)! + 1);
    }
  }

  const inputArgs: string[] = [];
  for (const stem of stemOrder) {
    inputArgs.push('-stream_loop', '-1', '-i', join(stemsDir, stem));
  }

  const filterParts: string[] = [];
  const stemBranchQueue = new Map<string, string[]>();

  for (let idx = 0; idx < stemOrder.length; idx++) {
    const stem = stemOrder[idx];
    const count = stemUseCounts.get(stem)!;
    const branches: string[] = [];
    for (let b = 0; b < count; b++) {
      branches.push(`[st${idx}_${b}]`);
    }
    stemBranchQueue.set(stem, branches);

    if (count === 1) {
      filterParts.push(`[${idx}:a]aformat=sample_rates=48000:channel_layouts=stereo${branches[0]}`);
    } else {
      filterParts.push(`[${idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=${count}${branches.join('')}`);
    }
  }

  const segLabels: string[] = [];
  for (let i = 0; i < arrangements.length; i++) {
    const shot = arrangements[i];
    const durStr = shot.duration_s.toFixed(3);
    const segLabel = `[seg${i}]`;
    segLabels.push(segLabel);

    if (shot.state === 'vacuum_silence' || shot.active_stems.length === 0) {
      filterParts.push(`anullsrc=r=48000:cl=stereo:d=${durStr}${segLabel}`);
      continue;
    }

    const trimmedLabels: string[] = [];
    for (let k = 0; k < shot.active_stems.length; k++) {
      const stem = shot.active_stems[k];
      const srcLabel = stemBranchQueue.get(stem)!.shift()!;
      const trimLabel = `[tr${i}_${k}]`;
      filterParts.push(`${srcLabel}atrim=0:${durStr},asetpts=PTS-STARTPTS${trimLabel}`);
      trimmedLabels.push(trimLabel);
    }

    const lowpass = shot.state === 'felt_whisper' ? 'lowpass=f=650,' : '';
    const vol = `${lowpass}volume=${shot.volume_envelope_db}dB`;
    if (trimmedLabels.length === 1) {
      const src = trimmedLabels[0];
      filterParts.push(`${src}${vol}${segLabel}`);
    } else {
      filterParts.push(`${trimmedLabels.join('')}amix=inputs=${trimmedLabels.length}:duration=shortest:normalize=0,${vol}${segLabel}`);
    }
  }

  if (segLabels.length === 1) {
    filterParts.push(`${segLabels[0]}loudnorm=I=-23:TP=-1.0:LRA=7[aout]`);
  } else {
    filterParts.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=0:a=1,loudnorm=I=-23:TP=-1.0:LRA=7[aout]`);
  }

  return { inputArgs, filterComplex: filterParts.join(';') };
}

const AUDIO_LANE_KINDS = ['google', 'gemini', 'elevenlabs', 'vertex'] as const;
type AudioLaneKind = (typeof AUDIO_LANE_KINDS)[number];

/** Default TTS lane when the caller does not name one: the API-key lanes when
 *  GEMINI_API_KEY is present (backward compatible), otherwise the ADC-only
 *  Vertex lane (GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID). */
function defaultAudioLaneKind(cfg: ReturnType<typeof loadConfig>): AudioLaneKind {
  return cfg.geminiApiKey ? 'google' : 'vertex';
}

/** One constructor for every TTS lane (dialogue_render and voice_synthesize_line). */
function makeAudioLane(kind: AudioLaneKind, cfg: ReturnType<typeof loadConfig>): AudioLane {
  if (kind === 'vertex') {
    return VertexTtsLane.fromConfig(cfg);
  }
  if (kind === 'gemini') {
    if (!cfg.geminiApiKey) throw errValidation('missing GEMINI_API_KEY for Gemini TTS lane', 'set GEMINI_API_KEY in .env');
    return new GeminiTTSLane(cfg.geminiApiKey);
  }
  if (kind === 'elevenlabs') {
    const key = process.env.ELEVENLABS_API_KEY;
    if (!key) throw errValidation('missing ELEVENLABS_API_KEY', 'set ELEVENLABS_API_KEY in .env or use the google lane');
    return new ElevenLabsAudioLane(key);
  }
  if (!cfg.geminiApiKey) throw errValidation('missing GEMINI_API_KEY for audio lane', 'set GEMINI_API_KEY in .env');
  return new GoogleAudioLane(cfg.geminiApiKey);
}

export function registerAudioTools(server: McpServer, studioRoot: string): void {
  const paths = studioPaths(studioRoot);

  server.tool(
    'dialogue_render',
    'Synthesizes isolated 48kHz broadcast WAV dialogue stems for a shot. Default lane: Vertex Gemini TTS over ADC (GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID) when GEMINI_API_KEY is absent, else Google Text-to-Speech; explicit lane google/gemini/elevenlabs/vertex accepted. Billed and ledgered.',
    {
      shot_id: z.string(),
      film_id: z.string().optional(),
      voice_name: z.string().optional(),
      lane: z.enum(['google', 'elevenlabs', 'gemini', 'vertex']).optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const shot = await shotShow(paths, filmId, a.shot_id);
        const dialogueList = shot.audioBlock?.dialogue ?? [];
        if (dialogueList.length === 0) {
          throw errValidation(
            `shot "${a.shot_id}" has no dialogue lines in its audio_block`,
            'add dialogue lines with shot_update before calling dialogue_render',
          );
        }

        const cfg = loadConfig();
        if (!cfg.studioLive) throw errValidation('real generation lanes are disabled (STUDIO_LIVE=0)', 'set STUDIO_LIVE=1 to enable billed calls');
        const laneKind = a.lane ?? defaultAudioLaneKind(cfg);

        const audioLane: AudioLane = makeAudioLane(laneKind, cfg);

        const audioDir = paths.audioDir(filmId);
        await mkdir(audioDir, { recursive: true });

        const results: Array<{
          line_index: number;
          line: string;
          audio_path: string;
          duration_s: number;
          cost_usd: number;
        }> = [];

        let totalCostUsd = 0;

        return serializeFilmSubmission(studioRoot, filmId, async () => {
        for (let i = 0; i < dialogueList.length; i++) {
          const item = dialogueList[i];
          let lineVoiceName = a.voice_name;
          let lineVoiceId: string | undefined;
          let lineLaneKind = a.lane;

          if (item.voiceRef) {
            try {
              const profPath = `${paths.assetDir(filmId, 'characters', item.voiceRef)}/voice_profile.json`;
              const profRaw = await readFile(profPath, 'utf8');
              const prof = JSON.parse(profRaw);
              if (prof.voiceId) {
                lineVoiceId = prof.voiceId;
                if (!lineVoiceName) lineVoiceName = prof.voiceId;
              }
              if (!lineLaneKind && prof.provider) {
                lineLaneKind = prof.provider;
              }
            } catch {
              // Plain or legacy character without voice_profile.json
            }
          }

          const currentLaneKind = lineLaneKind ?? defaultAudioLaneKind(cfg);
          const lineAudioLane = currentLaneKind === audioLane.kind ? audioLane : makeAudioLane(currentLaneKind, cfg);

          const estimatedCost = lineAudioLane.price({ dialogue: item.line, voiceId: lineVoiceId });
          await ensureBudget(paths, filmId, estimatedCost);

          const artifact = await lineAudioLane.synthesize({
            dialogue: item.line,
            voiceName: lineVoiceName,
            voiceId: lineVoiceId,
          });

          const filename = `${a.shot_id}_line_${i + 1}.wav`;
          const filePath = paths.audioPath(filmId, filename);
          await recordSpend(paths, filmId, artifact.costUsd);
          totalCostUsd += artifact.costUsd;

          const ledgerLine = (artifactPath: string) => JSON.stringify({
            ts: new Date().toISOString(),
            tool: 'dialogue_render',
            lane: lineAudioLane.kind,
            film_id: filmId,
            shot_id: a.shot_id,
            cost_usd: artifact.costUsd,
            verdict: 'kept',
            artifact_path: artifactPath,
          });
          try {
            await writeFile(filePath, artifact.audioData);
          } catch (error) {
            await appendLine(paths.ledgerPath(filmId), ledgerLine('')).catch(() => {});
            throw error;
          }
          await appendLine(paths.ledgerPath(filmId), ledgerLine(filePath));

          results.push({
            line_index: i + 1,
            line: item.line,
            audio_path: filePath,
            duration_s: artifact.durationEstimateS,
            cost_usd: artifact.costUsd,
          });
        }

        return out({
          shot_id: a.shot_id,
          film_id: filmId,
          total_cost_usd: Number(totalCostUsd.toFixed(5)),
          lines: results,
        });
        });
      }),
  );

  server.tool(
    'dialogue_table_read',
    'Table-reads a sequence: estimates every dialogue line duration (DialogueDNA pace + pause tags), scans lines against the kill list, measures existing stems via ffprobe, flags shots whose dialogue overflows their duration, and concatenates existing stems into audio/table_read_<sequence>.wav when every line is rendered. Zero spend — synthesis stays in dialogue_render.',
    {
      sequence: z.string(),
      film_id: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        if (!/^[a-z0-9_-]+$/i.test(a.sequence)) {
          throw errValidation(`invalid sequence id "${a.sequence}"`, 'use lowercase letters/digits with - or _');
        }
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const shotFiles = (await readdir(paths.shotsDir(filmId)).catch(() => [] as string[]))
          .filter((f) => f.endsWith('.json')).sort();
        if (shotFiles.length === 0) {
          throw errValidation(`film "${filmId}" has no shots to table-read`, 'create shots with dialogue for this sequence first');
        }
        type ShotRow = { id: string; sequence: string; durationS: number; audioBlock?: { dialogue?: Array<{ voiceRef?: string; line: string }> } };
        const shots: ShotRow[] = [];
        for (const f of shotFiles) {
          try { shots.push(JSON.parse(await readFile(join(paths.shotsDir(filmId), f), 'utf8')) as ShotRow); } catch { /* skip unreadable */ }
        }
        const inSeq = shots.filter((s) => s.sequence === a.sequence);
        if (inSeq.length === 0) {
          throw errValidation(`sequence "${a.sequence}" has no shots in film "${filmId}"`, 'pass a sequence that exists in the shot table');
        }
        const dnaByCharacter: Record<string, DialogueDNA> = {};
        const existingStems = new Set<string>();
        const measured = new Map<string, number>();
        for (const shot of inSeq) {
          const dialogue = shot.audioBlock?.dialogue ?? [];
          for (let i = 0; i < dialogue.length; i++) {
            const stemPath = paths.audioPath(filmId, `${shot.id}_line_${i + 1}.wav`);
            try { await stat(stemPath); existingStems.add(stemPath); } catch { /* unrendered */ }
            if (existingStems.has(stemPath)) {
              const probe = await probeMedia(stemPath).catch(() => null);
              if (probe && probe.durationS > 0) measured.set(`${shot.id}#${i + 1}`, probe.durationS);
            }
            const ref = dialogue[i].voiceRef;
            if (ref && !(ref in dnaByCharacter)) {
              try {
                dnaByCharacter[ref] = JSON.parse(await readFile(join(paths.assetDir(filmId, 'characters', ref), 'dialogue_dna.json'), 'utf8')) as DialogueDNA;
              } catch { /* no DNA on file */ }
            }
          }
        }
        const plan = buildTableReadPlan(
          inSeq.map((s) => ({ id: s.id, sequence: s.sequence, durationS: s.durationS, dialogue: s.audioBlock?.dialogue ?? [] })),
          { sequence: a.sequence, dnaByCharacter, existingStems, measured, stemPathFor: (shotId, i) => paths.audioPath(filmId, `${shotId}_line_${i}.wav`) },
        );
        let tableReadPath: string | null = null;
        if (plan.lines.length > 0 && plan.unrenderedCount === 0) {
          const listPath = paths.audioPath(filmId, `table_read_${a.sequence}_list.txt`);
          tableReadPath = paths.audioPath(filmId, `table_read_${a.sequence}.wav`);
          const listBody = plan.lines.map((l) => `file '${l.stemPath.replace(/'/g, "'\\''")}'`).join('\n') + '\n';
          await writeFile(listPath, listBody);
          try {
            await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1', tableReadPath]);
          } finally {
            await rm(listPath, { force: true }).catch(() => {});
          }
        }
        return out({
          film_id: filmId,
          sequence: a.sequence,
          lines: plan.lines.map((l) => ({
            shot_id: l.shotId, line_index: l.lineIndex, voice_ref: l.voiceRef ?? null, line: l.line,
            estimated_s: l.estimatedS, measured_s: l.measuredS, stem_path: l.stemPath,
            rendered: l.rendered, flags: l.flags, motto: l.motto,
          })),
          per_shot: plan.perShot.map((p) => ({ shot_id: p.shotId, duration_s: p.durationS, spoken_s: p.spokenS, fit: p.fit })),
          unrendered_count: plan.unrenderedCount,
          table_read_path: tableReadPath,
          total_estimated_s: plan.totalEstimatedS,
          total_cost_usd: 0,
        });
      }),
  );

  server.tool(
    'dialogue_import',
    'Imports an external dialogue recording (e.g. Google AI Studio web capture) at zero API cost, checks non-silent audio via ffprobe/volumedetect, and transcodes/normalizes to 48kHz 16-bit mono PCM WAV.',
    {
      shot_id: z.string(),
      source_audio_path: z.string(),
      film_id: z.string().optional(),
      line_index: z.number().int().min(1).optional(),
      normalize_lufs: z.number().optional(),
    },
    async (a) =>
      guard(async () => {
        if (!a.shot_id.trim()) {
          throw errValidation('shot_id is required', 'pass the target shot id');
        }
        if (!a.source_audio_path.trim()) {
          throw errValidation('source_audio_path is required', 'pass the path to the captured audio file');
        }
        if (a.normalize_lufs !== undefined && (!Number.isFinite(a.normalize_lufs) || a.normalize_lufs < -70 || a.normalize_lufs > -5)) {
          throw errValidation('normalize_lufs must be between -70 and -5 LUFS', 'omit normalize_lufs for -16 LUFS default or pass a value in [-70, -5]');
        }

        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        await shotShow(paths, filmId, a.shot_id);

        const resolvedSource = await resolveAudioSourcePath(studioRoot, paths.filmDir(filmId), a.source_audio_path);
        const lineIdx = a.line_index ?? 1;
        const destPath = paths.audioPath(filmId, `${a.shot_id}_line_${lineIdx}.wav`);
        const ingested = await ingestAndNormalizeAudio({
          sourcePath: resolvedSource,
          destPath,
          label: a.source_audio_path,
          normalizeLufs: a.normalize_lufs,
        });

        return out({
          film_id: filmId,
          shot_id: a.shot_id,
          line_index: lineIdx,
          audio_path: ingested.audioPath,
          sample_rate_hz: ingested.sampleRateHz,
          channels: ingested.channels,
          duration_s: ingested.durationS,
          max_volume_db: ingested.maxVolumeDb,
          mean_volume_db: ingested.meanVolumeDb,
          zero_api_cost: true,
        });
      }),
  );

  server.tool(
    'acoustic_match',
    'Convolves a raw dialogue WAV stem with the acoustic environment of the location (stone cavern reverb, snow forest damping, wooden cabin resonance) and normalizes to -14 LUFS broadcast standard.',
    {
      shot_id: z.string(),
      film_id: z.string().optional(),
      line_index: z.number().optional(),
      environment: z.enum(['snow_forest', 'stone_cavern', 'wooden_cabin', 'interior_hall', 'open_field']).optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const shot = await shotShow(paths, filmId, a.shot_id);
        const lineIdx = a.line_index ?? 1;
        const rawFileName = `${a.shot_id}_line_${lineIdx}.wav`;
        const rawFilePath = paths.audioPath(filmId, rawFileName);

        try {
          await stat(rawFilePath);
        } catch {
          throw errValidation(
            `raw dialogue stem "${rawFileName}" not found`,
            'run dialogue_render or dialogue_import first to generate the raw speech stem before acoustic matching',
          );
        }

        await requireValidAudioFile(rawFilePath, rawFileName);

        let env = a.environment;
        if (!env) {
          const geo = (shot.geoBlock || '').toLowerCase();
          if (geo.includes('stone') || geo.includes('cave') || geo.includes('cavern') || geo.includes('ruin')) {
            env = 'stone_cavern';
          } else if (geo.includes('snow') || geo.includes('ice') || geo.includes('blizzard') || geo.includes('forest')) {
            env = 'snow_forest';
          } else if (geo.includes('cabin') || geo.includes('wood') || geo.includes('timber') || geo.includes('hearth')) {
            env = 'wooden_cabin';
          } else if (geo.includes('hall') || geo.includes('interior') || geo.includes('palace')) {
            env = 'interior_hall';
          } else {
            env = 'open_field';
          }
        }

        const FILTER_RECIPES: Record<string, string> = {
          snow_forest: 'lowpass=f=4500,volume=1.0',
          stone_cavern: 'aecho=0.8:0.88:40:0.35,highpass=f=100',
          wooden_cabin: 'equalizer=f=300:t=q:w=1.2:g=2.5,lowpass=f=7500',
          interior_hall: 'aecho=0.8:0.7:25:0.25',
          open_field: 'highpass=f=80',
        };

        const acousticFilter = FILTER_RECIPES[env];
        const fullFilter = `${acousticFilter},loudnorm=I=-14:TP=-1.0:LRA=11`;

        const outputFileName = `${a.shot_id}_line_${lineIdx}_diegetic.wav`;
        const outputFilePath = paths.audioPath(filmId, outputFileName);

        const outProbe = await execFfmpegWavAtomic(
          ['-y', '-nostdin', '-i', rawFilePath, '-af', fullFilter, '-ar', '48000', '-c:a', 'pcm_s16le'],
          outputFilePath,
        );

        return out({
          shot_id: a.shot_id,
          diegetic_audio_path: outputFilePath,
          environment: env,
          filter_graph: fullFilter,
          target_lufs: -14,
          sample_rate_hz: outProbe.audioSampleRate ?? 48000,
          ffmpeg_applied: true,
        });
      }),
  );

  server.tool(
    'soundscape_build',
    'Synthesizes an ambient diegetic room-tone and SFX 48kHz WAV bed for a shot from audio_block.sfx (or ingests/loops an optional source_audio_path).',
    {
      shot_id: z.string(),
      film_id: z.string().optional(),
      source_audio_path: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        if (a.source_audio_path !== undefined && !a.source_audio_path.trim()) {
          throw errValidation('source_audio_path must not be blank when provided', 'omit source_audio_path for procedural synthesis or pass a valid audio file path');
        }

        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const shot = await shotShow(paths, filmId, a.shot_id);
        const sfx = shot.audioBlock?.sfx?.trim();
        if (!sfx && !a.source_audio_path) {
          throw errValidation(
            `shot "${a.shot_id}" has no sfx specified in its audio_block`,
            'define sfx text (e.g. "wind, crackling hearth") with shot_update or pass source_audio_path before building soundscape',
          );
        }

        const dur = shot.durationS > 0 ? shot.durationS : 4;
        const wavPath = paths.audioPath(filmId, `${a.shot_id}_soundscape.wav`);
        const manifestPath = paths.audioPath(filmId, `${a.shot_id}_soundscape.txt`);

        let ffmpegArgs: string[];
        if (a.source_audio_path) {
          const resolvedSource = await resolveAudioSourcePath(studioRoot, paths.filmDir(filmId), a.source_audio_path);
          await requireValidAudioFile(resolvedSource, a.source_audio_path);
          ffmpegArgs = [
            '-y', '-nostdin', '-stream_loop', '-1', '-i', resolvedSource, '-vn',
            '-af', `atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,loudnorm=I=-24:TP=-1.5:LRA=11`,
            '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le',
          ];
        } else {
          const filterComplex = buildSoundscapeFilterGraph(sfx!, dur);
          ffmpegArgs = [
            '-y', '-nostdin', '-filter_complex', filterComplex, '-map', '[aout]',
            '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le',
          ];
        }

        const wavProbe = await execFfmpegWavAtomic(ffmpegArgs, wavPath, 2);
        const sfxSpec = sfx || `imported:${basename(a.source_audio_path!)}`;
        await writeFile(manifestPath, `SFX SPEC: ${sfxSpec}\nDURATION: ${dur}s\nROOM_TONE: active\nAUDIO_WAV: ${wavPath}\n`);

        return out({
          shot_id: a.shot_id,
          film_id: filmId,
          sfx_spec: sfxSpec,
          duration_s: wavProbe.durationS,
          sample_rate_hz: wavProbe.audioSampleRate ?? 48000,
          channels: wavProbe.audioChannels ?? 2,
          soundscape_audio_path: wavPath,
          manifest_path: manifestPath,
        });
      }),
  );

  server.tool(
    'score_arrange_dynamic',
    'Arranges an additive multi-track musical score across shot emotional tension states (felt_whisper, creeping_dread, epic_swell, vacuum_silence), applying dynamic volume envelopes, spectral low-pass filtering, and EBU R128 (-23 LUFS) mastering.',
    {
      film_id: z.string().optional(),
      stems_dir: z.string(),
      shots: z.array(
        z.object({
          shot_id: z.string(),
          state: z.enum(['felt_whisper', 'creeping_dread', 'epic_swell', 'vacuum_silence']),
          duck_db: z.number().optional(),
        }),
      ),
    },
    async (a) =>
      guard(async () => {
        if (a.shots.length === 0) {
          throw errValidation('shots array must not be empty', 'pass at least one shot arrangement in shots');
        }

        const filmId = await resolveFilmOrThrow(paths, a.film_id);

        let stemFiles: string[] = [];
        try {
          stemFiles = (await readdir(a.stems_dir)).filter((f) => f.endsWith('.wav') || f.endsWith('.mp3'));
        } catch {
          throw errValidation(
            `stems directory "${a.stems_dir}" not found or cannot be read`,
            'provide a valid stems directory containing stem audio files',
          );
        }

        if (stemFiles.length === 0) {
          throw errValidation(
            `no audio stems (.wav/.mp3) found in "${a.stems_dir}"`,
            'ensure stems directory contains stem files',
          );
        }

        // State-named stems (written by music_bridge_dispatch engine=lyria) map directly:
        // felt_whisper = melody bed, creeping_dread = underscore/drone, epic_swell = full mix.
        const melodyStem = stemFiles.find((f) => f === 'felt_whisper.wav')
          ?? stemFiles.find((f) => f.includes('melody') || f.includes('lead') || f.includes('theme'))
          ?? stemFiles[0];
        const droneStem = stemFiles.find((f) => f === 'creeping_dread.wav')
          ?? stemFiles.find((f) => f.includes('drone') || f.includes('bass') || f.includes('sub'))
          ?? null;

        let totalDurationS = 0;
        const shotArrangements: ShotScoreArrangement[] = [];

        for (const item of a.shots) {
          const shot = await shotShow(paths, filmId, item.shot_id);
          const dur = shot.durationS > 0 ? shot.durationS : 4;
          totalDurationS += dur;

          let active: string[] = [];
          let volumeDb = 0;
          let filter = 'volume=1.0';

          switch (item.state) {
            case 'felt_whisper':
              active = [melodyStem];
              volumeDb = item.duck_db ?? -18;
              filter = `lowpass=f=650,volume=${volumeDb}dB`;
              break;
            case 'creeping_dread':
              active = [melodyStem, ...(droneStem ? [droneStem] : [])];
              volumeDb = item.duck_db ?? -12;
              filter = `volume=${volumeDb}dB`;
              break;
            case 'epic_swell':
              active = [...stemFiles];
              volumeDb = item.duck_db ?? -2;
              filter = `volume=${volumeDb}dB`;
              break;
            case 'vacuum_silence':
              active = [];
              volumeDb = -99;
              filter = 'volume=0';
              break;
          }

          shotArrangements.push({
            shot_id: item.shot_id,
            duration_s: dur,
            state: item.state,
            active_stems: active,
            volume_envelope_db: volumeDb,
            filter,
          });
        }

        // Probe every active stem referenced across shots before executing FFmpeg
        const referencedStems = [...new Set(shotArrangements.flatMap((s) => s.active_stems))];
        for (const stemName of referencedStems) {
          await requireValidAudioFile(join(a.stems_dir, stemName), stemName);
        }

        const { inputArgs, filterComplex } = buildScoreFilterGraph(a.stems_dir, shotArrangements);
        const manifestPath = paths.audioPath(filmId, 'score_manifest.json');
        const scoreMasterPath = paths.audioPath(filmId, 'score_master.wav');

        const scoreProbe = await execFfmpegWavAtomic(
          [
            '-y', '-nostdin',
            ...inputArgs,
            '-filter_complex', filterComplex,
            '-map', '[aout]',
            '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le',
          ],
          scoreMasterPath,
          2,
        );

        const manifestData = {
          film_id: filmId,
          total_duration_s: totalDurationS,
          actual_duration_s: scoreProbe.durationS,
          target_lufs: -23,
          shots: shotArrangements,
          created_at: new Date().toISOString(),
        };
        await writeFile(manifestPath, JSON.stringify(manifestData, null, 2), 'utf8');

        return out({
          film_id: filmId,
          total_duration_s: totalDurationS,
          actual_duration_s: scoreProbe.durationS,
          sample_rate_hz: scoreProbe.audioSampleRate ?? 48000,
          channels: scoreProbe.audioChannels ?? 2,
          target_lufs: -23,
          score_audio_path: scoreMasterPath,
          manifest_path: manifestPath,
          shots: shotArrangements,
        });
      }),
  );

  server.tool(
    'music_bridge_dispatch',
    'Compiles dramatic tension-state prompts (felt_whisper, creeping_dread, epic_swell, vacuum_silence) for stems under audio/stems/ and mixes them via score_arrange_dynamic. engine="lyria" generates real 48kHz WAV stems live over Google ADC (GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID, no API key; vacuum_silence is never generated — silence is procedural); engine="suno"|"udio" compile prompts for Suno/Udio and optionally queue jobs to WebBridgeServer.',
    {
      film_id: z.string().optional(),
      theme_melody: z.string(),
      states: z
        .array(z.enum(['felt_whisper', 'creeping_dread', 'epic_swell', 'vacuum_silence']))
        .default(['felt_whisper', 'creeping_dread', 'epic_swell']),
      instruments: z.array(z.string()).optional(),
      bpm: z.number().optional(),
      engine: z.enum(['suno', 'udio', 'lyria']).default('suno'),
      dispatch_to_bridge: z.boolean().default(false),
    },
    async (a) =>
      guard(async () => {
        if (!a.theme_melody.trim()) {
          throw errValidation('theme_melody is required', 'describe the recurring leitmotif melody and mood');
        }
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const stemsDir = join(paths.audioDir(filmId), 'stems');
        await mkdir(stemsDir, { recursive: true });

        const instrumentsStr = (a.instruments ?? []).join(', ');
        const queue = getSharedBridgeQueue(studioRoot);

        const promptFor = (st: 'felt_whisper' | 'creeping_dread' | 'epic_swell' | 'vacuum_silence'): { prompt: string; bpm: number } => {
          if (st === 'felt_whisper') {
            return {
              bpm: a.bpm ?? 60,
              prompt: `Haunting delicate theme based on "${a.theme_melody}". Intimate solo acoustic, ${instrumentsStr || 'felt piano and weeping cello'}, soft melancholic reverb.`,
            };
          }
          if (st === 'creeping_dread') {
            return {
              bpm: a.bpm ?? 70,
              prompt: `Ominous suspenseful variation on "${a.theme_melody}". Dark analog synth drone, 35Hz sub-bass, ${instrumentsStr || 'dissonant strings'}, ticking tension.`,
            };
          }
          if (st === 'epic_swell') {
            return {
              bpm: a.bpm ?? 88,
              prompt: `Massive orchestral crescendo on "${a.theme_melody}". Brass Braam, war drums, ${instrumentsStr || 'soaring choir and strings'}, trailer climax.`,
            };
          }
          return {
            bpm: a.bpm ?? 50,
            prompt: `Total vacuum of silence, isolated sub-harmonic heartbeat pulse on "${a.theme_melody}".`,
          };
        };

        const promptsManifestPath = join(stemsDir, 'music_bridge_prompts.json');

        if (a.engine === 'lyria') {
          const cfg = loadConfig();
          if (!cfg.studioLive) {
            throw errValidation('real generation lanes are disabled (STUDIO_LIVE=0)', 'set STUDIO_LIVE=1 to enable billed calls');
          }

          const specs: Array<Record<string, unknown>> = [];
          let totalCostUsd = 0;

          return serializeFilmSubmission(studioRoot, filmId, async () => {
            const lane = LyriaMusicLane.fromConfig(cfg);
            for (const st of a.states) {
              const { prompt, bpm } = promptFor(st);
              const expectedWavPath = join(stemsDir, `${st}.wav`);

              // Silence is procedural on the master timeline: never spend a generation on it.
              if (st === 'vacuum_silence') {
                specs.push({
                  state: st, suggested_bpm: bpm, prompt, expected_wav_path: expectedWavPath,
                  generated: false, skipped: 'vacuum_silence is rendered as silence by score_arrange_dynamic',
                });
                continue;
              }

              const estimatedCost = lane.price({ prompt });
              await ensureBudget(paths, filmId, estimatedCost);
              const artifact = await lane.synthesize({ prompt: `${prompt} Instrumental score, no vocals, no lyrics.` });
              await recordSpend(paths, filmId, artifact.costUsd);
              totalCostUsd += artifact.costUsd;

              const ledgerLine = (artifactPath: string) => JSON.stringify({
                ts: new Date().toISOString(),
                tool: 'music_bridge_dispatch',
                lane: lane.kind,
                film_id: filmId,
                state: st,
                cost_usd: artifact.costUsd,
                verdict: 'kept',
                artifact_path: artifactPath,
              });
              try {
                await writeFile(expectedWavPath, artifact.audioData);
              } catch (error) {
                await appendLine(paths.ledgerPath(filmId), ledgerLine('')).catch(() => {});
                throw error;
              }
              await appendLine(paths.ledgerPath(filmId), ledgerLine(expectedWavPath));

              specs.push({
                state: st,
                suggested_bpm: bpm,
                prompt,
                expected_wav_path: expectedWavPath,
                generated: true,
                duration_s: artifact.durationS,
                cost_usd: artifact.costUsd,
              });
            }

            await writeFile(
              promptsManifestPath,
              JSON.stringify({ film_id: filmId, engine: a.engine, theme_melody: a.theme_melody, total_cost_usd: totalCostUsd, specs }, null, 2),
              'utf8',
            );

            return out({
              film_id: filmId,
              engine: a.engine,
              lane: lane.kind,
              stems_dir: stemsDir,
              prompts_manifest_path: promptsManifestPath,
              total_cost_usd: Number(totalCostUsd.toFixed(5)),
              specs,
              next_step: `Stems written to ${stemsDir} (48kHz WAV); call score_arrange_dynamic(film_id="${filmId}", stems_dir="${stemsDir}", shots=[...]).`,
            });
          });
        }

        const specs = a.states.map((st) => {
          const { prompt, bpm } = promptFor(st);
          const bridgeJob = a.dispatch_to_bridge
            ? queue.enqueue({
                target: 'music_stem',
                film_id: filmId,
                asset_id: st,
                prompt,
                model_hint: a.engine,
                metadata: { state: st, bpm },
              })
            : undefined;

          return {
            state: st,
            suggested_bpm: bpm,
            prompt,
            expected_wav_path: join(stemsDir, `${st}.wav`),
            ...(bridgeJob ? { bridge_job_id: bridgeJob.id } : {}),
          };
        });

        await writeFile(
          promptsManifestPath,
          JSON.stringify({ film_id: filmId, engine: a.engine, theme_melody: a.theme_melody, specs }, null, 2),
          'utf8',
        );

        return out({
          film_id: filmId,
          engine: a.engine,
          stems_dir: stemsDir,
          prompts_manifest_path: promptsManifestPath,
          specs,
          next_step: `Generate or drop WAV stems in ${stemsDir}, then call score_arrange_dynamic(film_id="${filmId}", stems_dir="${stemsDir}", shots=[...]).`,
        });
      }),
  );

  // -------------------------------------------------------------------------
  // Voice Bible: versioned voice locks (enroll / list / verify)
  // -------------------------------------------------------------------------

  server.tool(
    'voice_enroll_character',
    'Enrolls a character voice: validates a reference stem, normalizes it to 24kHz mono LINEAR16, registers it as an artifact and appends an immutable versioned voice_lock_id to the Voice Bible.',
    {
      character_id: z.string(),
      reference_audio_path: z.string(),
      delivery_profile: z
        .object({ pace: z.string().optional(), pitch: z.string().optional(), accent: z.string().optional(), emotion: z.string().optional() })
        .optional(),
      provider_config: z
        .object({ provider: z.string().optional(), model: z.string().optional(), persona: z.string().optional(), voice_id: z.string().optional() })
        .optional(),
      film_id: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const src = await resolveAudioSourcePath(studioRoot, paths.filmDir(filmId), a.reference_audio_path);
        const res = await enrollVoice(paths, filmId, {
          characterId: a.character_id,
          referenceAudioPath: src,
          deliveryProfile: a.delivery_profile,
          providerConfig: a.provider_config,
        });
        return out({
          character_id: a.character_id,
          voice_lock_id: res.voice_lock_id,
          version: res.version,
          reused: res.reused,
          reference_audio_path: res.lock.reference_audio_path,
          reference_audio_uri: res.lock.reference_audio_uri,
          reference_sha256: res.lock.reference_sha256,
          sample_duration_s: res.lock.sample_duration_s,
          metadata_uri: res.lock.metadata_uri,
          bible_path: res.bible_path,
          warnings: res.warnings,
        });
      }),
  );

  server.tool(
    'voice_list_locks',
    'Lists the Voice Bible locks of one character (or every enrolled character in the film), marking the active lock.',
    { character_id: z.string().optional(), film_id: z.string().optional() },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const charIds = a.character_id
          ? [a.character_id]
          : (await readdir(join(paths.assetsDir(filmId), 'characters')).catch(() => [] as string[])).sort();

        const entries: Array<Record<string, unknown>> = [];
        for (const charId of charIds) {
          const bible = await readVoiceBible(paths, filmId, charId);
          if (!bible) continue;
          for (const lock of bible.locks) {
            entries.push({
              character_id: charId,
              voice_lock_id: lock.voice_lock_id,
              version: lock.version,
              active: bible.active_lock_id === lock.voice_lock_id,
              sample_duration_s: lock.sample_duration_s,
              reference_audio_uri: lock.reference_audio_uri,
              delivery_profile: lock.delivery_profile,
              created_at: lock.created_at,
            });
          }
        }
        return out({ film_id: filmId, count: entries.length, locks: entries });
      }),
  );

  server.tool(
    'voice_verify_asset',
    'Checks that an audio file IS a character reference stem for a voice lock: compares sha256 and duration and names the mismatch. Byte identity only — it cannot prove a synthesized line sounds like the character.',
    {
      character_id: z.string(),
      audio_path: z.string(),
      voice_lock_id: z.string().optional(),
      film_id: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const audioPath = await resolveAudioSourcePath(studioRoot, paths.filmDir(filmId), a.audio_path);
        const res = await verifyVoiceAsset(paths, filmId, a.character_id, audioPath, a.voice_lock_id);
        return out(res);
      }),
  );

  server.tool(
    'voice_synthesize_line',
    'Synthesizes one dialogue line with a character voice lock enforced: refuses without a valid lock, applies the lock provider/voice, bills and ledgers the call, and registers the stem as an artifact carrying the lock id. Returns voice_lock_verified.',
    {
      character_id: z.string(),
      text: z.string(),
      voice_lock_id: z.string().optional(),
      film_id: z.string().optional(),
      line_id: z.string().optional(),
      emotion_override: z.string().optional(),
      output_path: z.string().optional(),
      lane: z.enum(['google', 'gemini', 'elevenlabs', 'vertex']).optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        if (!a.text.trim()) throw errValidation('text is required', 'pass the line to synthesize');
        assertId(a.character_id, 'character');
        await assertAssetExists(paths, filmId, 'characters', a.character_id);
        const bible = await readVoiceBible(paths, filmId, a.character_id);
        const { lock, verified, warnings } = lockForSynthesis(bible, a.character_id, a.voice_lock_id);
        const lineSlug = (a.line_id ?? 'line').replace(/[^\w.-]+/g, '_');

        const cfg = loadConfig();
        if (!cfg.studioLive) {
          throw errValidation('real generation lanes are disabled (STUDIO_LIVE=0)', 'set STUDIO_LIVE=1 to enable billed calls');
        }

        const rawProvider = a.lane ?? lock.provider_config.provider ?? defaultAudioLaneKind(cfg);
        if (!(AUDIO_LANE_KINDS as readonly string[]).includes(rawProvider)) {
          throw errValidation(
            `unsupported voice provider "${rawProvider}"`,
            `use one of ${AUDIO_LANE_KINDS.join(', ')}`,
          );
        }
        const lane = makeAudioLane(rawProvider as AudioLaneKind, cfg);

        return serializeFilmSubmission(studioRoot, filmId, async () => {
          const voiceId = lock.provider_config.voice_id;
          const emotion = a.emotion_override ?? lock.delivery_profile.emotion;
          const estimatedCost = lane.price({ dialogue: a.text, voiceId });
          await ensureBudget(paths, filmId, estimatedCost);
          const artifact = await lane.synthesize({
            dialogue: a.text,
            voiceName: voiceId ?? lock.provider_config.persona,
            voiceId,
            ...(emotion ? { style: emotion } : {}),
          });
          // Spend is recorded before the file write: a failed write must never
          // hide a provider charge.
          await recordSpend(paths, filmId, artifact.costUsd);

          const dest = a.output_path
            ? await resolveOutPath(paths.filmDir(filmId), a.output_path)
            : paths.audioPath(
                filmId,
                `${a.character_id}_${lineSlug}_${lock.voice_lock_id}_${Date.now()}.wav`,
              );
          const ledgerLine = (artifactPath: string, verifiedNow: boolean) =>
            JSON.stringify({
              ts: new Date().toISOString(),
              tool: 'voice_synthesize_line',
              lane: lane.kind,
              film_id: filmId,
              character_id: a.character_id,
              voice_lock_id: lock.voice_lock_id,
              voice_lock_verified: verifiedNow,
              cost_usd: artifact.costUsd,
              artifact_path: artifactPath,
            });
          try {
            await mkdir(dirname(dest), { recursive: true });
            await writeFile(dest, artifact.audioData);
          } catch (e) {
            await rm(dest, { force: true }).catch(() => {});
            await appendLine(paths.ledgerPath(filmId), ledgerLine('', verified)).catch(() => {});
            throw e;
          }

          // Re-read the active lock: a concurrent enrollment may have moved it
          // while this line was being synthesized.
          const after = await readVoiceBible(paths, filmId, a.character_id);
          const verifiedNow = verified && after?.active_lock_id === lock.voice_lock_id;
          const finalWarnings = verifiedNow ? warnings : [...warnings, 'lock_changed_during_synthesis'];
          await appendLine(paths.ledgerPath(filmId), ledgerLine(dest, verifiedNow));

          const registered = await registerArtifact(paths, filmId, dest, {
            kind: 'audio',
            metadata: {
              character_id: a.character_id,
              voice_lock_id: lock.voice_lock_id,
              voice_lock_verified: verifiedNow,
              text: a.text,
              ...(emotion ? { emotion } : {}),
            },
          });

          return out({
            character_id: a.character_id,
            voice_lock_id: lock.voice_lock_id,
            voice_lock_verified: verifiedNow,
            warnings: finalWarnings,
            audio_path: dest,
            artifact_id: registered.asset_id,
            artifact_sha256: registered.sha256,
            duration_s: artifact.durationEstimateS,
            cost_usd: artifact.costUsd,
            lane: lane.kind,
            ...(emotion ? { delivery_emotion: emotion } : {}),
          });
        });
      }),
  );

  server.tool(
    'audio_package_scene_stems',
    'Bundles a scene audio package with exact timeline offsets (ms): per-shot dialogue stems, soundscapes, and the score master, plus duck windows for music under dialogue. EDL-style table for downstream crossfade/assembly. Zero spend.',
    {
      film_id: z.string().optional(),
      sequence: z.string(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const files = (await readdir(paths.shotsDir(filmId)).catch(() => [] as string[]))
          .filter((f) => f.endsWith('.json'))
          .sort();
        const shots = [];
        for (const f of files) {
          const s = await shotShow(paths, filmId, f.replace(/\.json$/, ''));
          if (s.sequence === a.sequence) shots.push(s);
        }
        if (shots.length === 0) {
          throw errNotFound(`no shots in sequence "${a.sequence}"`, 'create them with shot_create');
        }

        const audioFiles = await listAudioFiles(paths, filmId);
        const entries: Array<{ role: string; shot_id?: string; path: string; offset_ms: number; duration_ms: number }> = [];
        let cursorMs = 0;
        for (const shot of shots) {
          const stems = resolveShotAudioStems(paths, filmId, shot.id, audioFiles);
          for (const p of stems.dialoguePaths) {
            const pr = await probeMedia(p);
            if (pr.exists && pr.hasAudio) {
              entries.push({ role: 'dialogue', shot_id: shot.id, path: p, offset_ms: cursorMs, duration_ms: Math.round(pr.durationS * 1000) });
            }
          }
          if (stems.sfxPath) {
            const pr = await probeMedia(stems.sfxPath);
            if (pr.exists && pr.hasAudio) {
              entries.push({ role: 'ambience', shot_id: shot.id, path: stems.sfxPath, offset_ms: cursorMs, duration_ms: Math.round(pr.durationS * 1000) });
            }
          }
          cursorMs += Math.round(shot.durationS * 1000);
        }

        if (audioFiles.includes('score_master.wav')) {
          const scorePath = paths.audioPath(filmId, 'score_master.wav');
          const pr = await probeMedia(scorePath);
          if (pr.exists && pr.hasAudio) {
            entries.push({ role: 'music', path: scorePath, offset_ms: 0, duration_ms: Math.round(pr.durationS * 1000) });
          }
        }

        const duckWindows = entries
          .filter((e) => e.role === 'dialogue')
          .map((e) => ({ start_ms: e.offset_ms, end_ms: e.offset_ms + e.duration_ms }));

        const packagePath = join(paths.audioDir(filmId), `stem_package_${a.sequence}.json`);
        await mkdir(paths.audioDir(filmId), { recursive: true });
        await writeFile(
          packagePath,
          JSON.stringify(
            { film_id: filmId, sequence: a.sequence, total_duration_ms: cursorMs, entries, duck_windows: duckWindows },
            null,
            2,
          ),
          'utf8',
        );
        const registered = await registerArtifact(paths, filmId, packagePath, {
          kind: 'manifest',
          metadata: { sequence: a.sequence, roles: [...new Set(entries.map((e) => e.role))] },
        });

        return out({
          film_id: filmId,
          sequence: a.sequence,
          total_duration_ms: cursorMs,
          entries,
          duck_windows: duckWindows,
          package_path: packagePath,
          artifact_id: registered.asset_id,
        });
      }),
  );

  // -------------------------------------------------------------------------
  // Phase 2 — captions / transcribe (the ear)
  // -------------------------------------------------------------------------

  const TimedWordSchema = z.object({
    word: z.string().min(1),
    start_s: z.number().finite().nonnegative(),
    end_s: z.number().finite().positive(),
  });

  // One validator for every source of words (inline args and transcript files):
  // finite, 0 <= start < end, non-decreasing order. Anything else would render
  // as "Infinity:NaN:NaN" captions.
  const validateWords = (list: TimedWord[], label: string): TimedWord[] => {
    let prevStart = -1;
    return list.map((w, i) => {
      const word = typeof w?.word === 'string' ? w.word.trim() : '';
      const start = Number(w?.start_s);
      const end = Number(w?.end_s);
      if (
        word.length === 0 ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end <= start ||
        start < prevStart
      ) {
        throw errValidation(
          `invalid word ${i} in ${label}: ${JSON.stringify(w)}`,
          'each entry needs word (string), finite 0 <= start_s < end_s, in non-decreasing order',
        );
      }
      prevStart = start;
      return { word, start_s: start, end_s: end };
    });
  };

  const readTranscriptWords = async (
    filmDir: string,
    words: TimedWord[] | undefined,
    transcriptPath: string | undefined,
  ): Promise<TimedWord[]> => {
    if (words && words.length > 0) return validateWords(words, 'words[]');
    if (!transcriptPath) {
      throw errValidation(
        'words[] or transcript_path is required',
        'pass words: [{word, start_s, end_s}] or the JSON written by dialogue_transcribe',
      );
    }
    const resolved = await resolveStudioFile(studioRoot, filmDir, transcriptPath);
    const parsed = JSON.parse(await readFile(resolved, 'utf8')) as TimedWord[] | { words?: TimedWord[] };
    const list = Array.isArray(parsed) ? parsed : parsed.words;
    if (!Array.isArray(list) || list.length === 0) {
      throw errValidation(
        `no words[] in transcript ${transcriptPath}`,
        'the transcript must be the JSON written by dialogue_transcribe',
      );
    }
    return validateWords(list, `transcript ${transcriptPath}`);
  };

  server.tool(
    'dialogue_transcribe',
    'Word-level transcript of a dialogue stem. With the known TTS script it forced-aligns the script onto detected speech (deterministic, offline, WER 0 by construction); without a script it transcribes with Gemini (API key, Vertex ADC fallback) and ledgers the call.',
    {
      film_id: z.string().optional(),
      shot_id: z.string().optional(),
      line_index: z.number().int().min(1).optional(),
      audio_path: z.string().optional(),
      script: z.string().optional(),
      engine: z.enum(['auto', 'align', 'gemini']).default('auto'),
      model: z.string().optional(),
      write: z.boolean().default(true),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const filmDir = paths.filmDir(filmId);
        const lineIdx = a.line_index ?? 1;

        const shot = a.shot_id ? await shotShow(paths, filmId, a.shot_id) : undefined;
        let audioPath: string;
        if (a.audio_path) {
          audioPath = await resolveAudioSourcePath(studioRoot, filmDir, a.audio_path);
        } else if (a.shot_id) {
          audioPath = paths.audioPath(filmId, `${a.shot_id}_line_${lineIdx}.wav`);
          try {
            await stat(audioPath);
          } catch {
            throw errValidation(
              `dialogue stem not found for ${a.shot_id} line ${lineIdx}`,
              'run dialogue_render or dialogue_import first, or pass audio_path explicitly',
            );
          }
        } else {
          throw errValidation('audio_path or shot_id is required', 'pass the stem path or the shot whose line should be transcribed');
        }

        const probe = await requireValidAudioFile(audioPath, basename(audioPath));
        const script = a.script ?? shot?.audioBlock?.dialogue?.[lineIdx - 1]?.line;
        const engine = a.engine === 'auto' ? (script ? 'align' : 'gemini') : a.engine;

        let words: TimedWord[];
        let asrMeta: Record<string, unknown> = {};
        let speechDetected: boolean | null = null;
        if (engine === 'align') {
          if (!script) {
            throw errValidation(
              'the align engine needs the TTS script',
              'pass script="..." or use engine="gemini" for open transcription',
            );
          }
          const segments = await detectSpeechSegments(audioPath);
          speechDetected = segments.length > 0;
          words = alignScriptToAudio(tokenizeScript(script), segments, probe.durationS);
          asrMeta = {
            speech_segments: segments.length,
            // A silent stem falls back to spreading the script over the file;
            // that is a guess, so it must never be reported as a 0-WER match.
            ...(speechDetected ? {} : { warning: 'no_speech_detected: timings are a uniform fallback, not alignment' }),
          };
        } else {
          const auth = await resolveCriticAuth(studioRoot);
          const asr = await transcribeAudioWithGemini(audioPath, auth, { model: a.model, durationS: probe.durationS });
          words = asr.words;
          if (asr.estimatedUsd > 0) {
            await recordSpend(paths, filmId, asr.estimatedUsd);
            await appendLine(
              paths.ledgerPath(filmId),
              JSON.stringify({
                ts: new Date().toISOString(),
                film_id: filmId,
                tool: 'dialogue_transcribe',
                model: asr.model,
                prompt_tokens: asr.promptTokens,
                candidate_tokens: asr.candidateTokens,
                total_tokens: asr.totalTokens,
                cost_usd: asr.estimatedUsd,
                estimated: true,
              }) + '\n',
            );
          }
          asrMeta = {
            model: asr.model,
            prompt_tokens: asr.promptTokens,
            candidate_tokens: asr.candidateTokens,
            total_tokens: asr.totalTokens,
            estimated_usd: asr.estimatedUsd,
          };
        }

        const lastWordEnd = words.length > 0 ? words[words.length - 1].end_s : 0;
        const transcriptPath = join(
          paths.audioDir(filmId),
          `${basename(audioPath).replace(/\.[^.]+$/, '')}_words.json`,
        );
        // Never persist the uniform fallback of a silent stem: a later
        // captions_verify on that file would score it WER 0.
        const wroteTranscript = a.write && speechDetected !== false;
        if (wroteTranscript) {
          await mkdir(dirname(transcriptPath), { recursive: true });
          await writeFile(
            transcriptPath,
            JSON.stringify(
              {
                audio_path: audioPath,
                duration_s: probe.durationS,
                script: script ?? null,
                engine,
                speech_detected: speechDetected,
                words,
              },
              null,
              2,
            ),
            'utf8',
          );
        }

        return out({
          film_id: filmId,
          shot_id: a.shot_id ?? null,
          line_index: a.shot_id ? lineIdx : null,
          audio_path: audioPath,
          duration_s: probe.durationS,
          engine,
          script: script ?? null,
          text: wordsToText(words),
          words,
          speech_detected: speechDetected,
          wer_vs_script: script && speechDetected !== false ? computeWer(script, words) : null,
          last_word_end_s: lastWordEnd,
          tail_gap_s: Number(Math.max(0, probe.durationS - lastWordEnd).toFixed(3)),
          transcript_path: wroteTranscript ? transcriptPath : null,
          ...asrMeta,
        });
      }),
  );

  server.tool(
    'captions_build',
    'Builds word-timed captions from a transcript: standard SRT plus kinetic ASS (3-word punch phrasing, spring pop, hook card) for Shorts/Reels/TikTok.',
    {
      film_id: z.string().optional(),
      words: z.array(TimedWordSchema).optional(),
      transcript_path: z.string().optional(),
      format: z.enum(['srt', 'ass', 'both']).default('both'),
      words_per_cue: z.number().int().min(1).max(12).optional(),
      words_per_chunk: z.number().int().min(1).max(5).optional(),
      title_hook: z.string().optional(),
      name: z.string().optional(),
      out_dir: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const filmDir = paths.filmDir(filmId);
        const words = await readTranscriptWords(filmDir, a.words, a.transcript_path);

        const outDir = a.out_dir
          ? await resolveOutPath(filmDir, a.out_dir)
          : join(filmDir, 'captions');
        await mkdir(outDir, { recursive: true });
        const name = (a.name ?? 'captions').replace(/[^\w.-]+/g, '_');

        const srtPath = join(outDir, `${name}.srt`);
        const assPath = join(outDir, `${name}.ass`);
        const srt = buildSrt(words, { wordsPerCue: a.words_per_cue });
        const ass = generateKineticAssSubtitles(words, {
          titleHook: a.title_hook,
          wordsPerChunk: a.words_per_chunk,
        });
        if (a.format !== 'ass') await writeFile(srtPath, srt, 'utf8');
        if (a.format !== 'srt') await writeFile(assPath, ass, 'utf8');

        return out({
          film_id: filmId,
          word_count: words.length,
          srt_path: a.format === 'ass' ? null : srtPath,
          ass_path: a.format === 'srt' ? null : assPath,
        });
      }),
  );

  server.tool(
    'captions_verify',
    'Verifies a transcript against the known TTS text: word error rate with substitution/insertion/deletion counts. Passes only at WER 0.',
    {
      reference: z.string(),
      words: z.array(TimedWordSchema).optional(),
      transcript_path: z.string().optional(),
      film_id: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const words = await readTranscriptWords(paths.filmDir(filmId), a.words, a.transcript_path);
        const result = computeWer(a.reference, words);
        return out({
          reference: a.reference,
          text: wordsToText(words),
          ...result,
          passed: result.wer === 0,
        });
      }),
  );

  server.tool(
    'film_caption',
    'Attaches captions to a cut: writes an SRT sidecar next to the video, or burns the kinetic ASS captions into a new MP4 with FFmpeg.',
    {
      film_id: z.string().optional(),
      video_path: z.string(),
      words: z.array(TimedWordSchema).optional(),
      transcript_path: z.string().optional(),
      srt_path: z.string().optional(),
      mode: z.enum(['sidecar', 'burn']).default('sidecar'),
      title_hook: z.string().optional(),
      out_path: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        const filmId = await resolveFilmOrThrow(paths, a.film_id);
        const filmDir = paths.filmDir(filmId);
        const videoPath = await resolveStudioFile(studioRoot, filmDir, a.video_path);
        const probe = await probeMedia(videoPath);
        if (!probe.exists || !probe.hasVideo || probe.durationS <= 0.05) {
          throw errValidation(
            `invalid video stream in "${a.video_path}"`,
            'pass a readable video file (mp4/mov/mkv/webm) with a video stream',
          );
        }

        const base = basename(videoPath).replace(/\.[^.]+$/, '');
        const captionsDir = join(filmDir, 'captions');
        await mkdir(captionsDir, { recursive: true });

        if (a.mode === 'sidecar') {
          let srt: string;
          if (a.srt_path) {
            srt = await readFile(await resolveStudioFile(studioRoot, filmDir, a.srt_path), 'utf8');
          } else {
            const words = await readTranscriptWords(filmDir, a.words, a.transcript_path);
            srt = buildSrt(words);
          }
          const srtPath = a.out_path ? await resolveOutPath(filmDir, a.out_path) : join(dirname(videoPath), `${base}.srt`);
          await writeFile(srtPath, srt, 'utf8');
          return out({ film_id: filmId, mode: 'sidecar', video_path: videoPath, srt_path: srtPath });
        }

        const words = await readTranscriptWords(filmDir, a.words, a.transcript_path);
        const assPath = join(captionsDir, `${base}_burn.ass`);
        await writeFile(
          assPath,
          generateKineticAssSubtitles(words, { titleHook: a.title_hook }),
          'utf8',
        );
        const outputPath = a.out_path
          ? await resolveOutPath(filmDir, a.out_path)
          : join(captionsDir, `${base}_captioned.mp4`);

        // FFmpeg filter paths: forward slashes, colon escaped, quoted.
        const filterPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
        const args = [
          '-y', '-i', videoPath,
          '-vf', `ass=filename='${filterPath}'`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'copy',
          outputPath,
        ];
        try {
          await execFileAsync('ffmpeg', args);
        } catch (err: unknown) {
          const msg = (err as { stderr?: string; message?: string }).stderr || (err as Error).message;
          throw errValidation(
            `caption burn-in failed: ${msg.slice(-300)}`,
            'verify the video decodes and the ASS file is readable, then retry',
          );
        }
        const outProbe = await probeMedia(outputPath);
        if (!outProbe.exists || !outProbe.hasVideo) {
          throw errValidation('captioned MP4 failed ffprobe verification', 're-run film_caption after checking the source video');
        }
        return out({
          film_id: filmId,
          mode: 'burn',
          video_path: videoPath,
          ass_path: assPath,
          output_path: outputPath,
          duration_s: outProbe.durationS,
        });
      }),
  );
}
