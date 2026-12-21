// src/store/voice_bible.ts — the Voice Bible: versioned, verifiable voice locks.
//
// A lock is a published fact about a character's voice: the reference stem
// (24 kHz mono LINEAR16), its sha256, the delivery profile and the provider
// config. Every lock is immutable once enrolled; a new enrollment is a new
// version. `qc_lint_shot` and `voice_synthesize_line` verify against the
// ACTIVE lock; dialogue_render still reads the legacy profile.
import { execFile as execFileCb } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { readJson, writeJsonAtomic } from './fs.js';
import { errNotFound, errValidation, StudioError } from '../errors.js';
import type { StudioPaths } from './paths.js';
import { probeMedia } from '../qa/critic.js';
import { registerArtifact } from './artifacts.js';
import { assertAssetExists } from './asset.js';
import { assertId } from './film.js';

const execFile = promisify(execFileCb);

export interface VoiceDeliveryProfile {
  pace?: string;
  pitch?: string;
  accent?: string;
  emotion?: string;
}

export interface VoiceProviderConfig {
  provider?: string;
  model?: string;
  persona?: string;
  voice_id?: string;
}

export interface VoiceLock {
  voice_lock_id: string;
  version: number;
  character_id: string;
  reference_audio_path: string;
  reference_audio_uri: string;
  reference_sha256: string;
  sample_duration_s: number;
  delivery_profile: VoiceDeliveryProfile;
  provider_config: VoiceProviderConfig;
  metadata_uri: string;
  created_at: string;
}

export interface VoiceBible {
  character_id: string;
  active_lock_id: string | null;
  locks: VoiceLock[];
  updated_at: string;
}

/** JSON with sorted keys at every level: config identity is key-order blind. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Per-character serialization of the read-modify-write in enrollVoice: two
// concurrent enrollments must not compute the same version and overwrite.
const enrollChains = new Map<string, Promise<unknown>>();
function withCharacterLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = enrollChains.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  enrollChains.set(key, run.catch(() => undefined));
  return run;
}

export function voiceBiblePath(paths: StudioPaths, filmId: string, characterId: string): string {
  return join(paths.assetDir(filmId, 'characters', characterId), 'voice_bible.json');
}

/** The bible, or null when the character has none. Corruption is loud. */
export async function readVoiceBible(
  paths: StudioPaths,
  filmId: string,
  characterId: string,
): Promise<VoiceBible | null> {
  try {
    return await readJson<VoiceBible>(voiceBiblePath(paths, filmId, characterId));
  } catch (e) {
    if (e instanceof StudioError && e.code === 'NOT_FOUND') return null;
    throw e;
  }
}

async function writeVoiceBible(paths: StudioPaths, filmId: string, bible: VoiceBible): Promise<string> {
  const path = voiceBiblePath(paths, filmId, bible.character_id);
  await writeJsonAtomic(path, { ...bible, updated_at: new Date().toISOString() });
  return path;
}

/** Active lock of a character, or null when none is enrolled. */
export async function activeVoiceLock(
  paths: StudioPaths,
  filmId: string,
  characterId: string,
): Promise<VoiceLock | null> {
  const bible = await readVoiceBible(paths, filmId, characterId);
  if (!bible?.active_lock_id) return null;
  return bible.locks.find((l) => l.voice_lock_id === bible.active_lock_id) ?? null;
}

export interface SynthesisLock {
  lock: VoiceLock;
  /** True only when the lock is the character's ACTIVE lock. */
  verified: boolean;
  warnings: string[];
}

/**
 * Resolves the lock a synthesis call must use. Refuses when there is no bible,
 * no lock, or the requested lock is not one of this character's; a valid but
 * inactive lock is allowed with a warning (flagged, never silently verified).
 */
export function lockForSynthesis(
  bible: VoiceBible | null,
  characterId: string,
  requestedLockId?: string,
): SynthesisLock {
  if (!bible) {
    throw errValidation(
      `no Voice Bible for character "${characterId}"`,
      'enroll the voice first with voice_enroll_character',
    );
  }
  if (bible.character_id !== characterId) {
    throw errValidation(
      `Voice Bible belongs to "${bible.character_id}", not "${characterId}"`,
      'read the bible of the character you are synthesizing',
    );
  }
  const id = requestedLockId ?? bible.active_lock_id;
  if (!id) {
    throw errValidation(
      `character "${characterId}" has no active voice lock`,
      'enroll the voice first with voice_enroll_character',
    );
  }
  const lock = bible.locks.find((l) => l.voice_lock_id === id);
  if (!lock) {
    if (!requestedLockId) {
      throw errValidation(
        `active voice lock "${id}" is missing from the Voice Bible`,
        're-enroll with voice_enroll_character or pass an existing voice_lock_id',
      );
    }
    throw errValidation(
      `voice_lock_unverified: "${id}" is not a lock of character "${characterId}"`,
      'list the enrolled locks with voice_list_locks and pass one of its ids',
    );
  }
  if (lock.character_id !== characterId) {
    throw errValidation(
      `voice_lock_unverified: "${id}" belongs to "${lock.character_id}"`,
      'use a lock of this character (voice_list_locks)',
    );
  }
  const verified = lock.voice_lock_id === bible.active_lock_id;
  return {
    lock,
    verified,
    warnings: verified ? [] : [`lock_not_active: ${id} (active: ${bible.active_lock_id})`],
  };
}

export interface EnrollInput {
  characterId: string;
  referenceAudioPath: string;
  deliveryProfile?: VoiceDeliveryProfile;
  providerConfig?: VoiceProviderConfig;
}

export interface EnrollResult {
  voice_lock_id: string;
  version: number;
  bible_path: string;
  lock: VoiceLock;
  warnings: string[];
  /** True when an identical sample + config was already enrolled. */
  reused: boolean;
}

/** Measures peak/mean loudness of a stem (volumedetect). */
async function measureLoudness(filePath: string): Promise<{ maxDb: number; meanDb: number }> {
  let stderr = '';
  try {
    const res = await execFile('ffmpeg', ['-hide_banner', '-i', filePath, '-af', 'volumedetect', '-f', 'null', '-']);
    stderr = String((res as { stderr?: string }).stderr ?? '');
  } catch (err: unknown) {
    stderr = String((err as { stderr?: string }).stderr ?? '');
  }
  const max = stderr.match(/max_volume:\s*(-?[0-9.]+) dB/);
  const mean = stderr.match(/mean_volume:\s*(-?[0-9.]+) dB/);
  if (!max || !mean) {
    throw errValidation(
      `could not measure reference loudness (${filePath})`,
      'the stem must decode as audio; re-export it as WAV',
    );
  }
  return { maxDb: Number(max[1]), meanDb: Number(mean[1]) };
}

/**
 * Validates a reference sample, normalizes it to 24 kHz mono LINEAR16 WAV,
 * registers it as an artifact and appends a new immutable lock version.
 */
export async function enrollVoice(
  paths: StudioPaths,
  filmId: string,
  input: EnrollInput,
): Promise<EnrollResult> {
  assertId(input.characterId, 'character');
  await assertAssetExists(paths, filmId, 'characters', input.characterId);

  const probe = await probeMedia(input.referenceAudioPath);
  if (!probe.exists || !probe.hasAudio || probe.durationS <= 0) {
    throw errValidation(
      `reference audio is not a readable audio file: ${input.referenceAudioPath}`,
      'provide a clean mono WAV (10-30s of speech)',
    );
  }
  if (probe.durationS < 1) {
    throw errValidation(
      `reference audio is too short (${probe.durationS.toFixed(2)}s)`,
      'record 10-30s of clean speech',
    );
  }

  const warnings: string[] = [];
  if (probe.durationS < 10 || probe.durationS > 30) {
    warnings.push(`reference_duration_outside_10_30s: ${probe.durationS.toFixed(1)}s`);
  }

  return withCharacterLock(`${filmId}:${input.characterId}`, async () => {
    const charDir = paths.assetDir(filmId, 'characters', input.characterId);
    await mkdir(charDir, { recursive: true });
    const bible = (await readVoiceBible(paths, filmId, input.characterId)) ?? {
      character_id: input.characterId,
      active_lock_id: null,
      locks: [],
      updated_at: new Date().toISOString(),
    };
    const deliveryProfile = input.deliveryProfile ?? {};
    const providerConfig = input.providerConfig ?? {};

    const tmpPath = join(charDir, `.voice_ref_tmp_${process.pid}_${Date.now()}.wav`);
    let referenceSha256: string;
    try {
      await execFile('ffmpeg', [
        '-y', '-i', input.referenceAudioPath,
        '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le',
        tmpPath,
      ]);
      const { maxDb, meanDb } = await measureLoudness(tmpPath);
      if (maxDb > -0.1) {
        throw errValidation(`reference audio clips (max ${maxDb} dB)`, 're-record with headroom below -1 dB');
      }
      if (meanDb < -50) {
        throw errValidation(`reference audio is near-silent (mean ${meanDb} dB)`, 'record audible speech');
      }
      referenceSha256 = createHash('sha256').update(await readFile(tmpPath)).digest('hex');
    } catch (e) {
      await rm(tmpPath, { force: true });
      throw e;
    }

    // A lock is identified by its reference content AND its config: re-enrolling
    // the same sample with the same profile is a no-op, not a new version. A
    // lock whose reference file has vanished is never reused.
    const same = bible.locks.find(
      (l) =>
        l.reference_sha256 === referenceSha256 &&
        canonicalJson(l.delivery_profile) === canonicalJson(deliveryProfile) &&
        canonicalJson(l.provider_config) === canonicalJson(providerConfig),
    );
    if (same) {
      const stillThere = await probeMedia(same.reference_audio_path);
      if (stillThere.exists) {
        await rm(tmpPath, { force: true });
        bible.active_lock_id = same.voice_lock_id;
        const biblePath = await writeVoiceBible(paths, filmId, bible);
        return { voice_lock_id: same.voice_lock_id, version: same.version, bible_path: biblePath, lock: same, warnings, reused: true };
      }
    }

    const version = bible.locks.reduce((max, l) => Math.max(max, l.version), 0) + 1;
    const normalizedPath = join(charDir, `voice_reference_v${version}.wav`);
    await rename(tmpPath, normalizedPath);
    const normalizedProbe = await probeMedia(normalizedPath);
    const voiceLockId = `vl_${referenceSha256.slice(0, 8)}_${version}`;

    const artifact = await registerArtifact(paths, filmId, normalizedPath, {
      kind: 'audio',
      assetId: `voice_ref_${input.characterId}_v${version}`,
      metadata: { character_id: input.characterId, voice_lock_id: voiceLockId, version },
    });

    const lock: VoiceLock = {
      voice_lock_id: voiceLockId,
      version,
      character_id: input.characterId,
      reference_audio_path: normalizedPath,
      reference_audio_uri: pathToFileURL(normalizedPath).href,
      reference_sha256: referenceSha256,
      sample_duration_s: Number(normalizedProbe.durationS.toFixed(3)),
      delivery_profile: deliveryProfile,
      provider_config: providerConfig,
      metadata_uri: artifact.metadata_uri,
      created_at: new Date().toISOString(),
    };
    bible.locks.push(lock);
    bible.active_lock_id = voiceLockId;
    const biblePath = await writeVoiceBible(paths, filmId, bible);

    return { voice_lock_id: voiceLockId, version, bible_path: biblePath, lock, warnings, reused: false };
  });
}

export interface VoiceVerifyResult {
  character_id: string;
  voice_lock_id: string | null;
  active_lock_id: string | null;
  lock_found: boolean;
  lock_active: boolean;
  sha256: string;
  sha_matches_reference: boolean;
  duration_s: number;
  duration_matches_reference: boolean;
  verified: boolean;
}

/** Checks that a file IS a character's (active) reference stem, by sha256 and duration. */
export async function verifyVoiceAsset(
  paths: StudioPaths,
  filmId: string,
  characterId: string,
  audioPath: string,
  voiceLockId?: string,
): Promise<VoiceVerifyResult> {
  assertId(characterId, 'character');
  await assertAssetExists(paths, filmId, 'characters', characterId);
  const bible = await readVoiceBible(paths, filmId, characterId);
  if (!bible) {
    throw errNotFound(
      `no Voice Bible for character "${characterId}"`,
      'enroll the voice first with voice_enroll_character',
    );
  }
  const targetId = voiceLockId ?? bible.active_lock_id;
  const lock = bible.locks.find((l) => l.voice_lock_id === targetId);
  const probe = await probeMedia(audioPath);
  if (!probe.exists || !probe.hasAudio) {
    throw errValidation(`audio file is not readable: ${audioPath}`, 'pass an existing audio file');
  }
  const sha256 = createHash('sha256').update(await readFile(audioPath)).digest('hex');
  const shaMatches = lock ? sha256 === lock.reference_sha256 : false;
  const durationMatches = lock ? Math.abs(probe.durationS - lock.sample_duration_s) <= 0.05 : false;
  return {
    character_id: characterId,
    voice_lock_id: targetId ?? null,
    active_lock_id: bible.active_lock_id,
    lock_found: Boolean(lock),
    lock_active: Boolean(lock && bible.active_lock_id === lock.voice_lock_id),
    sha256,
    sha_matches_reference: shaMatches,
    duration_s: Number(probe.durationS.toFixed(3)),
    duration_matches_reference: durationMatches,
    verified: Boolean(lock && shaMatches && durationMatches),
  };
}
