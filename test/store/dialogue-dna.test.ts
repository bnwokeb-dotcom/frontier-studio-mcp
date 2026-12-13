// test/store/dialogue-dna.test.ts — S2/Task 2: DialogueDNA schema + store.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { studioPaths } from '../../src/store/paths.js';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { assetRegister } from '../../src/store/asset.js';
import { formatDialogueDNAClause, validateDialogueDNA, type DialogueDNA } from '../../src/store/dialogue_dna.js';

const ELIAS_DNA: DialogueDNA = {
  lexiconInclude: ['sign', 'filed', 'tonight', 'the copy', 'noted'],
  lexiconBanish: ['clean', 'family', 'honestly', 'feel'],
  sentenceLength: 'clipped (1-6 words)',
  grammarHabit: 'bare imperative; sentences land like signatures',
  evasionPattern: 'deflects to procedure and paperwork',
  profanity: 'none',
  addressHabit: 'first name once, then titles dropped entirely',
  pressureShift: 'sentences shorten further; pauses lengthen',
  attitude: 'every outcome is a filing waiting for a signature',
  unspeakable: 'that he already knows the empire is worthless',
  worldAnchor: 'money-laundering filings: who signs last, what a copy certifies',
  signatureTactics: ['warn by instruction', 'surrender by compliment'],
};

let root: string; let paths: ReturnType<typeof studioPaths>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fsm-dna-'));
  paths = studioPaths(root);
  await initStudio(paths);
  await filmCreate(paths, 'film_t', { title: 'T', logline: 'L' });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('formatDialogueDNAClause', () => {
  it('injects banish lexicon and unspeakable verbatim (compiler law)', () => {
    const clause = formatDialogueDNAClause(ELIAS_DNA);
    expect(clause).toContain('clean');
    expect(clause).toContain('honestly');
    expect(clause).toContain('that he already knows the empire is worthless');
    expect(clause).toContain('money-laundering filings');
    expect(clause).toContain('sign');
  });
});

describe('validateDialogueDNA', () => {
  it('rejects empty lexicon and missing unspeakable', () => {
    expect(() => validateDialogueDNA({ ...ELIAS_DNA, lexiconInclude: [] })).toThrow(/lexicon/i);
    expect(() => validateDialogueDNA({ ...ELIAS_DNA, unspeakable: ' ' })).toThrow(/unspeakable/i);
    expect(() => validateDialogueDNA({ ...ELIAS_DNA, attitude: '' })).toThrow(/attitude/i);
  });
  it('accepts a complete DNA', () => {
    expect(() => validateDialogueDNA(ELIAS_DNA)).not.toThrow();
  });
});

describe('assetRegister dialogue_dna persistence', () => {
  it('writes dialogue_dna.json and dialogue_dna.md for a character', async () => {
    const r = await assetRegister(paths, 'film_t', {
      kind: 'character', assetId: 'char_elias',
      descriptor: 'ELIAS — late 60s, gaunt, grey stubble.',
      voice: 'low, gravelled, measured.', acting: 'stillness as control.',
      dialogueDna: ELIAS_DNA,
    });
    const json = JSON.parse(await readFile(join(r.assetDir, 'dialogue_dna.json'), 'utf8'));
    expect(json.attitude).toBe(ELIAS_DNA.attitude);
    expect(json.lexiconBanish).toContain('honestly');
    const md = await readFile(join(r.assetDir, 'dialogue_dna.md'), 'utf8');
    expect(md).toContain('IDIOLECT');
    expect(md).toContain('empire is worthless');
  });

  it('refuses malformed DNA before writing anything', async () => {
    await expect(assetRegister(paths, 'film_t', {
      kind: 'character', assetId: 'char_bad',
      descriptor: 'BAD — a person.',
      voice: 'low.', acting: 'still.',
      dialogueDna: { ...ELIAS_DNA, lexiconInclude: ['only-one'] },
    })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(access(join(paths.assetDir('film_t', 'characters', 'char_bad'), 'descriptor.md'))).rejects.toThrow();
  });

  it('refuses dialogue_dna on non-characters', async () => {
    await expect(assetRegister(paths, 'film_t', {
      kind: 'location', assetId: 'loc_x',
      descriptor: 'A place.', dialogueDna: ELIAS_DNA,
    })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
