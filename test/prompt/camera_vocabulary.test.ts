// test/prompt/camera_vocabulary.test.ts — camera grammar is REAL in the
// prompt: movement enum + presets compile into explicit camera language.
// Found live: CameraBlock.movement was validated and stored but never
// reached the prompt — only free-text camera.move did.
import { describe, it, expect } from 'vitest';
import {
  CAMERA_MOVEMENTS,
  CAMERA_PRESETS,
  movementPhrase,
  resolveCameraPreset,
  cameraPresetNames,
} from '../../src/prompt/camera_vocabulary.js';
import { compileRenderPrompt } from '../../src/prompt/render_compile.js';

const base = {
  action: 'Elara kneels by the cold hearth and pulls the shawl over the wyrm.',
  camera: { lens: '50mm', move: 'slow push-in', reason: 'close the pressure on the concealment', framing: 'medium_ots' as const },
  mode: 't2v' as const,
};

describe('camera movement vocabulary', () => {
  it('every movement enum value has a deterministic phrase', () => {
    expect(CAMERA_MOVEMENTS.length).toBeGreaterThanOrEqual(11);
    for (const m of CAMERA_MOVEMENTS) {
      const p = movementPhrase(m);
      expect(p.length).toBeGreaterThan(3);
    }
  });

  it('movementPhrase returns a cinematic phrase for known movements and rejects unknown', () => {
    expect(movementPhrase('dolly_in')).toMatch(/dolly in/i);
    expect(movementPhrase('orbit_180')).toMatch(/orbit/i);
    expect(movementPhrase('rack_focus')).toMatch(/rack focus/i);
    expect(() => movementPhrase('moonwalk' as never)).toThrow(/unknown/i);
  });

  it('presets exist with human names and resolve to typed camera values', () => {
    const names = cameraPresetNames();
    expect(names).toContain('push_in');
    expect(names.length).toBeGreaterThanOrEqual(6);
    for (const n of names) {
      const p = resolveCameraPreset(n);
      expect(p.movement).toBeTruthy();
      expect(typeof p.lens).toBe('string');
      expect(typeof p.reason).toBe('string');
    }
  });

  it('resolveCameraPreset throws on unknown preset', () => {
    expect(() => resolveCameraPreset('not_a_move' as never)).toThrow(/unknown/i);
  });
});

describe('compileRenderPrompt carries the structured camera grammar', () => {
  it('a movement enum in the shot lands in the prompt as explicit camera language', () => {
    const r = compileRenderPrompt({
      ...base,
      camera: { ...base.camera, movement: 'dolly_in', rig: 'dolly_track', screenDirection: 'screen_left', depthOfField: 'shallow' },
    });
    expect(r.prompt).toMatch(/Camera movement:.*dolly in/i);
    expect(r.prompt).toMatch(/screen left/i);
    expect(r.prompt).toContain('shallow depth of field');
    expect(r.prompt).toContain('dolly_track');
  });

  it('without a movement enum, the prompt is unchanged from before (no camera line regression)', () => {
    const r = compileRenderPrompt(base);
    expect(r.prompt).toContain('Camera: 50mm (medium ots) — the camera slow push-in. close the pressure on the concealment');
    expect(r.prompt).not.toContain('Camera movement:');
  });

  it('movement enum is also emitted in i2v motion channel (camera motion) when present', () => {
    const r = compileRenderPrompt({
      ...base, mode: 'i2v',
      motion: { subject: 'her hand tightens on the shawl' },
      camera: { ...base.camera, movement: 'truck_left' },
    });
    expect(r.prompt).toMatch(/truck left/i);
  });
});

import { composeH3Prompt } from '../../src/tools/h3prompt.js';

describe('H3 prompt carries the structured camera grammar too (vultr lane)', () => {
  it('emits Camera movement only when the enum is set', () => {
    const without = composeH3Prompt({
      action: 'A coin turns on the table.',
      camera: { lens: '50mm', move: 'static hold', reason: 'let the beat read' },
      dialogue: [], durationS: 5, platePresents: false,
    });
    expect(without).not.toContain('Camera movement:');

    const withM = composeH3Prompt({
      action: 'A coin turns on the table.',
      camera: { lens: '50mm', move: 'slow push-in', reason: 'let the beat read', movement: 'dolly_in' },
      dialogue: [], durationS: 5, platePresents: false,
    });
    expect(withM).toMatch(/Camera movement:.*dolly in/i);
  });
});
