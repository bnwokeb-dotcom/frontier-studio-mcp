// test/qa/shot_contract.test.ts — Deterministic shot-contract linter:
// camera conflicts, speaking-shot refs, voice-lock verification, exclusion
// allowlist and the no-anatomy-negatives rule.
import { describe, it, expect } from 'vitest';
import {
  EXCLUSION_ALLOWLIST,
  isStuffedNegative,
  lintShotContract,
  sanitizeExclusions,
} from '../../src/qa/shot_contract.js';

const base = {
  action: 'Elara kneels by the hearth and lifts the scale.',
  camera: { move: 'dolly_in', lens: '50mm', framing: 'close_up' },
  refs: [
    { asset_id: 'char_elara', role: 'character' as const },
    { asset_id: 'loc_hall', role: 'location' as const },
  ],
  dialogue: [{ character_id: 'char_elara', line: 'It answers to me.', voice_lock_id: 'lock_elara_v2' }],
  voice_locks: { char_elara: 'lock_elara_v2' },
};

describe('sanitizeExclusions', () => {
  it('accepts only the output-surface allowlist and reports the rest', () => {
    const res = sanitizeExclusions(['subtitles', 'BORDERS', 'extra fingers', 'watermarks']);
    expect(res.accepted).toEqual(['subtitles', 'borders', 'watermarks']);
    expect(res.rejected).toEqual(['extra fingers']);
    expect(EXCLUSION_ALLOWLIST).toContain('logos');
  });

  it('is empty for undefined input', () => {
    expect(sanitizeExclusions(undefined)).toEqual({ accepted: [], rejected: [] });
  });
});

describe('isStuffedNegative', () => {
  it('flags anatomy and quality stuffing', () => {
    expect(isStuffedNegative('extra fingers, deformed face, bad hands')).toBe(true);
    expect(isStuffedNegative('blurry, low quality')).toBe(true);
  });

  it('does not flag a short surface exclusion', () => {
    expect(isStuffedNegative('subtitles, watermark')).toBe(false);
    expect(isStuffedNegative(undefined)).toBe(false);
  });
});

describe('lintShotContract', () => {
  it('passes a clean contract with a verified voice lock', () => {
    const res = lintShotContract(base);
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.normalized_contract.camera.move).toBe('dolly_in');
    expect(res.normalized_contract.dialogue[0].voice_lock_verified).toBe(true);
  });

  it('rejects conflicting camera moves and normalizes to the first', () => {
    const res = lintShotContract({ ...base, camera: { move: 'dolly_in and pan left' } });
    expect(res.ok).toBe(false);
    expect(res.errors.join('\n')).toMatch(/conflicting_camera_moves/);
    expect(res.normalized_contract.camera.move).toBe('dolly_in');
  });

  it('rejects a speaking shot without a character reference', () => {
    const res = lintShotContract({ ...base, refs: [{ asset_id: 'loc_hall', role: 'location' }] });
    expect(res.errors).toContain('missing_character_refs_on_speaking_shot');
  });

  it('rejects a missing, unknown or mismatched voice lock', () => {
    const missing = lintShotContract({
      ...base,
      dialogue: [{ character_id: 'char_elara', line: 'x' }],
    });
    expect(missing.errors.join('\n')).toMatch(/voice_lock_missing/);
    expect(missing.normalized_contract.dialogue[0].voice_lock_verified).toBe(false);

    const unknown = lintShotContract({ ...base, voice_locks: {} });
    expect(unknown.errors.join('\n')).toMatch(/voice_lock_unverified/);

    const mismatch = lintShotContract({
      ...base,
      dialogue: [{ character_id: 'char_elara', line: 'x', voice_lock_id: 'lock_other' }],
    });
    expect(mismatch.errors.join('\n')).toMatch(/voice_lock_mismatch/);
  });

  it('rejects stuffed negative prompts and never forwards them', () => {
    const res = lintShotContract({ ...base, negative_prompt: 'extra fingers, deformed face, bad hands, blurry' });
    expect(res.ok).toBe(false);
    expect(res.errors.join('\n')).toMatch(/negative_prompt_stuffed/);
    expect(res.normalized_contract.negative_prompt_removed).toBe(true);
    expect(JSON.stringify(res.normalized_contract)).not.toContain('fingers');
  });

  it('drops a short negative prompt with a warning instead of forwarding it', () => {
    const res = lintShotContract({ ...base, negative_prompt: 'no subtitles' });
    expect(res.ok).toBe(true);
    expect(res.warnings.join('\n')).toMatch(/negative_prompt_dropped/);
  });

  it('omits exclusions when the adapter does not support them', () => {
    const res = lintShotContract({ ...base, exclusions: ['subtitles'], supports_exclusions: false });
    expect(res.normalized_contract.exclusions).toEqual([]);
    expect(res.warnings.join('\n')).toMatch(/exclusions_not_supported_by_adapter/);
  });

  it('rejects an incomplete lighting contract', () => {
    const res = lintShotContract({ ...base, lighting_contract: { key_direction: 'left' } });
    expect(res.ok).toBe(false);
    expect(res.errors.join('\n')).toMatch(/lighting_contract_incomplete: color_temp_k/);
    expect(res.errors.join('\n')).toMatch(/lighting_contract_incomplete: exposure_lock/);
  });

  it('carries a complete lighting contract through normalization', () => {
    const lighting = {
      key_direction: 'camera_left',
      color_temp_k: 3200,
      shadow_hardness: 'hard',
      exposure_lock: true,
      forbidden_shifts: ['day_for_night', 'mixed_color_temp'],
    };
    const res = lintShotContract({ ...base, lighting_contract: lighting });
    expect(res.ok).toBe(true);
    expect(res.normalized_contract.lighting_contract).toEqual(lighting);
  });

  it('warns (does not reject) when one shot bundles several actions', () => {
    const res = lintShotContract({ ...base, action: 'Elara kneels. Then she lifts the scale; the hall darkens.' });
    expect(res.ok).toBe(true);
    expect(res.warnings).toContain('multiple_actions_in_one_shot');
  });
});
