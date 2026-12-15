// src/previz/queue.ts — Blender previz job requests for the Colab worker.
// Pure builder: shot record fields -> request.json the AdLab Colab worker
// (Desktop\AdLab-Blender-Colab) consumes from gs://adlab-render-jobs/jobs/<id>/.
import { errValidation } from '../errors.js';

export const PREVIZ_MOVES = ['orbit', 'dolly_in', 'crane_up', 'handheld_push', 'rack_focus_arc'] as const;
export type PrevizMove = (typeof PREVIZ_MOVES)[number];

export const PREVIZ_RIG_URL = 'https://storage.googleapis.com/adlab-render-jobs/bin/camera_rig.py';

const DIMS: Record<string, { width: number; height: number }> = {
  '21:9': { width: 1536, height: 672 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 960, height: 960 },
};

export interface PrevizRequestInput {
  shotId: string;
  move: string;
  frames?: number;
  fps?: number;
  aspectRatio?: string;
  sceneUri?: string;
  rigScriptUrl?: string;
}

export interface PrevizRequest {
  move: PrevizMove;
  frames: number;
  fps: number;
  width: number;
  height: number;
  aspect_ratio: string;
  shot_id: string;
  scene: string;
  rig_script: string;
}

export function buildPrevizRequest(input: PrevizRequestInput): PrevizRequest {
  if (!PREVIZ_MOVES.includes(input.move as PrevizMove)) {
    throw errValidation(
      `unknown previz move "${input.move}"`,
      `choose from ${PREVIZ_MOVES.join(', ')}`,
    );
  }
  const frames = input.frames ?? 144;
  if (!Number.isInteger(frames) || frames < 12 || frames > 720) {
    throw errValidation(`previz frames must be whole seconds of frames 12-720 (got ${frames})`, 'set frames to shot duration x fps, capped at 30s');
  }
  const fps = input.fps ?? 24;
  if (!Number.isInteger(fps) || fps < 12 || fps > 60) {
    throw errValidation(`previz fps must be 12-60 (got ${fps})`, 'use the shot fps (24 for cinema)');
  }
  const aspect = input.aspectRatio ?? '21:9';
  const dims = DIMS[aspect];
  if (!dims) {
    throw errValidation(`unsupported previz aspect "${aspect}"`, `choose from ${Object.keys(DIMS).join(', ')}`);
  }
  return {
    move: input.move as PrevizMove,
    frames,
    fps,
    width: dims.width,
    height: dims.height,
    aspect_ratio: aspect,
    shot_id: input.shotId,
    scene: input.sceneUri ?? '',
    rig_script: input.rigScriptUrl ?? PREVIZ_RIG_URL,
  };
}
