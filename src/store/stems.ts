// src/store/stems.ts — one resolver for a shot's audio stems.
//
// Dialogue lines are <shot>_line_<n>.wav (diegetic preferred when matched),
// the soundscape is <shot>_soundscape.wav, and a bare <shot>.wav is the legacy
// single-line stem. Shared by film_assemble and audio_package_scene_stems.
import { readdir } from 'node:fs/promises';
import type { StudioPaths } from './paths.js';

export interface ShotAudioStems {
  dialoguePaths: string[];
  sfxPath?: string;
}

export function resolveShotAudioStems(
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

export async function listAudioFiles(paths: StudioPaths, filmId: string): Promise<string[]> {
  try {
    return (await readdir(paths.audioDir(filmId))).sort();
  } catch {
    return [];
  }
}
