// src/prompt/camera_vocabulary.ts — the camera grammar that reaches the prompt.
//
// Found live (2026-12-20): CameraBlock.movement is validated by shot.ts
// (11-value enum) and stored, but the prompt compilers never read it — only
// free-text camera.move entered the prompt. A structured camera spec was
// dead weight. This module turns the enum (and a named preset library) into
// explicit camera language the video model can follow, per the official
// prompt guide (subject → action → scene → camera motion → style → audio).
//
// Pure — no I/O, no lanes, no clocks.

export const CAMERA_MOVEMENTS = [
  'static',
  'pan',
  'tilt',
  'dolly_in',
  'dolly_out',
  'truck_left',
  'truck_right',
  'pedestal_up',
  'pedestal_down',
  'orbit_180',
  'rack_focus',
] as const;

export type CameraMovement = (typeof CAMERA_MOVEMENTS)[number];

// Deterministic phrase per enum value — the wording a cinematographer would
// use and a video model understands (no jargon soup).
const MOVEMENT_PHRASES: Record<CameraMovement, string> = {
  static: 'static lock-off, the frame holds steady',
  pan: 'pan, the camera pivots horizontally on a fixed point',
  tilt: 'tilt, the camera rocks vertically on a fixed point',
  dolly_in: 'dolly in, the camera rolls toward the subject on a track',
  dolly_out: 'dolly out, the camera rolls away from the subject on a track',
  truck_left: 'truck left, the camera slides sideways left on a track',
  truck_right: 'truck right, the camera slides sideways right on a track',
  pedestal_up: 'pedestal up, the camera rises vertically without tilting',
  pedestal_down: 'pedestal down, the camera lowers vertically without tilting',
  orbit_180: 'orbit 180, the camera arcs 180 degrees around the subject',
  rack_focus: 'rack focus, focus pulls between two planes at speed',
};

export function movementPhrase(m: CameraMovement): string {
  const phrase = MOVEMENT_PHRASES[m];
  if (!phrase) {
    throw new Error(`unknown camera movement "${String(m)}" — allowed: ${CAMERA_MOVEMENTS.join(', ')}`);
  }
  return phrase;
}

export interface CameraPreset {
  movement: CameraMovement;
  lens: string;
  reason: string;
  framing?: 'extreme_wide' | 'master_wide' | 'medium_ots' | 'close_up' | 'extreme_close_up';
  rig?: 'tripod' | 'steadicam' | 'handheld' | 'technocrane' | 'dolly_track' | 'orbit_rig';
  depthOfField?: 'deep' | 'shallow' | 'rack_focus';
  screenDirection?: 'screen_left' | 'screen_right' | 'center';
}

// Named moves a shot can PICK instead of prose: each expands to the typed
// CameraBlock fields so the enum + presets compile into the same camera line.
export const CAMERA_PRESETS: Record<string, CameraPreset> = {
  push_in: {
    movement: 'dolly_in',
    lens: '50mm',
    reason: 'pressure closes on the subject as the choice lands',
    framing: 'medium_ots',
    rig: 'dolly_track',
    depthOfField: 'shallow',
  },
  pull_back: {
    movement: 'dolly_out',
    lens: '35mm',
    reason: 'the world returns around the subject as the moment breaks',
    framing: 'master_wide',
    rig: 'dolly_track',
    depthOfField: 'deep',
  },
  orbit_reveal: {
    movement: 'orbit_180',
    lens: '35mm',
    reason: 'the subject is revealed across the full 180-degree arc',
    framing: 'medium_ots',
    rig: 'orbit_rig',
    depthOfField: 'shallow',
  },
  crane_reveal: {
    movement: 'pedestal_up',
    lens: '24mm',
    reason: 'the frame rises to reveal the larger world around the subject',
    framing: 'extreme_wide',
    rig: 'technocrane',
    depthOfField: 'deep',
  },
  whip_pan: {
    movement: 'pan',
    lens: '24mm',
    reason: 'the frame snaps across the room on the beat, motion-blurred',
    framing: 'master_wide',
    rig: 'tripod',
    depthOfField: 'deep',
  },
  rack_focus: {
    movement: 'rack_focus',
    lens: '85mm',
    reason: 'focus pulls from the foreground to the subject as the truth lands',
    framing: 'close_up',
    rig: 'tripod',
    depthOfField: 'rack_focus',
  },
  tension_tilt: {
    movement: 'tilt',
    lens: '50mm',
    reason: 'the camera leans the world to the subject at the moment of threat',
    framing: 'medium_ots',
    rig: 'tripod',
    depthOfField: 'shallow',
  },
  sideways_follow: {
    movement: 'truck_left',
    lens: '35mm',
    reason: 'the camera tracks sideways with the walk, keeping the subject framed',
    framing: 'medium_ots',
    rig: 'dolly_track',
    depthOfField: 'shallow',
    screenDirection: 'screen_left',
  },
  locked_wide: {
    movement: 'static',
    lens: '24mm',
    reason: 'stillness is the shock tool — the wide holds and lets the beat read',
    framing: 'extreme_wide',
    rig: 'tripod',
    depthOfField: 'deep',
  },
  descent: {
    movement: 'pedestal_down',
    lens: '35mm',
    reason: 'the camera lowers to the floor as the subject collapses the frame',
    framing: 'master_wide',
    rig: 'technocrane',
    depthOfField: 'deep',
  },
};

export function cameraPresetNames(): string[] {
  return Object.keys(CAMERA_PRESETS).sort();
}

export function resolveCameraPreset(name: string): CameraPreset {
  const preset = CAMERA_PRESETS[name];
  if (!preset) {
    throw new Error(`unknown camera preset "${name}" — available: ${cameraPresetNames().join(', ')}`);
  }
  return preset;
}

/**
 * Merge overrides onto a preset. For resolving a preset into a full
 * CameraBlock-shaped value: the preset's fields fill in what the shot did
 * not specify.
 */
export function presetToCameraFields(
  preset: CameraPreset,
  overrides: Partial<CameraPreset> = {},
): CameraPreset {
  return { ...preset, ...overrides };
}
