// test/store/voice_bible_lock.test.ts — lock resolution for synthesis:
// a line is never synthesized on a guessed or foreign voice lock.
import { describe, it, expect } from 'vitest';
import { lockForSynthesis, type VoiceBible } from '../../src/store/voice_bible.js';

const lock = (id: string, version: number) => ({
  voice_lock_id: id,
  version,
  character_id: 'char_e',
  reference_audio_path: `C:/x/voice_reference_v${version}.wav`,
  reference_audio_uri: `file:///C:/x/voice_reference_v${version}.wav`,
  reference_sha256: `${version}`.repeat(64).slice(0, 64),
  sample_duration_s: 12,
  delivery_profile: {},
  provider_config: {},
  metadata_uri: 'file:///C:/x/meta.json',
  created_at: '2026-12-21T00:00:00.000Z',
});

const bible: VoiceBible = {
  character_id: 'char_e',
  active_lock_id: 'vl_a_2',
  locks: [lock('vl_a_1', 1), lock('vl_a_2', 2)],
  updated_at: '2026-12-21T00:00:00.000Z',
};

describe('lockForSynthesis', () => {
  it('uses the active lock and marks it verified', () => {
    const res = lockForSynthesis(bible, 'char_e');
    expect(res.lock.voice_lock_id).toBe('vl_a_2');
    expect(res.verified).toBe(true);
    expect(res.warnings).toEqual([]);
  });

  it('flags a valid but inactive lock instead of verifying it', () => {
    const res = lockForSynthesis(bible, 'char_e', 'vl_a_1');
    expect(res.lock.voice_lock_id).toBe('vl_a_1');
    expect(res.verified).toBe(false);
    expect(res.warnings.join()).toMatch(/lock_not_active/);
  });

  it('refuses a lock that is not the character s', () => {
    expect(() => lockForSynthesis(bible, 'char_e', 'vl_other_9')).toThrow(/voice_lock_unverified/);
  });

  it('refuses without a bible or without an active lock', () => {
    expect(() => lockForSynthesis(null, 'char_e')).toThrow(/no Voice Bible/);
    expect(() => lockForSynthesis({ ...bible, active_lock_id: null }, 'char_e')).toThrow(/no active voice lock/);
  });
});
