// test/dialogue/scan.test.ts — S3/Task 4: AI-phrase scanner + validator wiring.
import { describe, it, expect } from 'vitest';
import { scanDialogueLine } from '../../src/dialogue/scan.js';
import { validateShotTable, type ShotTablePlan } from '../../src/continuity/intelligence.js';

describe('scanDialogueLine', () => {
  it('convicts the Colossus antithesis motto', () => {
    const r = scanDialogueLine('A god does not die when you break its bone. It dies when you make it beg.');
    expect(r.motto).toBe(true);
    expect(r.flags.join(' ')).toMatch(/antithesis/);
  });

  it('convicts the second corpus motto (interchangeable register)', () => {
    const r = scanDialogueLine('Small men always bring iron to a conversation about blood.');
    expect(r.motto).toBe(true);
  });

  it('passes plain tactical lines (King, Daniel)', () => {
    expect(scanDialogueLine('Show me the boy.').flags).toEqual([]);
    expect(scanDialogueLine('Whose name is on the Meridian filings, Dad?').motto).toBe(false);
    expect(scanDialogueLine('I signed it away from you a year ago, Dad. You were already dying.').motto).toBe(false);
  });

  it('flags therapy/HR kill-list phrases in any mouth', () => {
    const r = scanDialogueLine('I need you to understand, let me be clear, we will circle back on this.');
    expect(r.flags.join(' ')).toMatch(/banned-lexicon/);
  });

  it('flags DNA-banished words for that speaker', () => {
    const r = scanDialogueLine('Sign it tonight, and the family is clean.', {
      lexiconBanish: ['clean', 'family', 'honestly'],
    });
    expect(r.flags.join(' ')).toMatch(/dna-banish.*family|family.*dna-banish|banned/);
    expect(r.flags.length).toBeGreaterThan(0);
  });

  it('flags exposition recited to an intimate', () => {
    const r = scanDialogueLine('You remember when we buried the seal under the millrace, as you know.');
    expect(r.flags.join(' ')).toMatch(/exposition/);
  });
});

const row = (dialogue_spoken?: string[]) => ({
  shot_id: 's1',
  camera_side: 'south of the anvil looking north',
  in_frame: 'Corvus at anvil',
  eyeline: 'to Malic frame-right',
  action: 'Corvus sets the hammer down and waits',
  others_idle_business: 'Malic keeps a hand on his sword pommel',
  light_lock: '5600K overcast skylight from north clerestory',
  last_frame: 'Corvus still, hammer resting on anvil face',
  speaker_id: 'corvus',
  dialogue_spoken,
});

describe('validateShotTable dialogue gate', () => {
  const plan = (rows: ReturnType<typeof row>[]): ShotTablePlan => ({
    floor_plan: 'FORGE — anvil center, trench south, camera south looking north, never crosses trench',
    rows: rows as never,
  });

  it('violates a motto line in dialogue_spoken', async () => {
    const r = await validateShotTable(plan([row(['A god does not die when you break its bone. It dies when you make it beg.'])]), []);
    expect(r.passed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/motto|antithesis/i);
  });

  it('passes plain dialogue', async () => {
    const r = await validateShotTable(plan([row(['Show me the boy.'])]), []);
    expect(r.violations.join(' ')).not.toMatch(/motto|antithesis/i);
  });
});
