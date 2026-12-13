// test/dialogue/table-read.test.ts — S3: table-read plan logic + dialogue_table_read tool.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { assetRegister } from '../../src/store/asset.js';
import { shotCreate } from '../../src/store/shot.js';
import { buildTableReadPlan } from '../../src/dialogue/table_read.js';
import type { DialogueDNA } from '../../src/store/dialogue_dna.js';

const exec = promisify(execFile);
const KING_DNA: DialogueDNA = {
  lexiconInclude: ['register', 'statute', 'track'], lexiconBanish: ['please', 'mercy'],
  sentenceLength: 'clipped (1-6 words)', grammarHabit: 'bare imperative', evasionPattern: 'restates the law',
  addressHabit: 'titles', pressureShift: 'repeats verbatim', attitude: 'law is mercy with paperwork',
  unspeakable: 'he has already decided to register not kill', worldAnchor: 'royal registry statute',
};

describe('buildTableReadPlan', () => {
  it('estimates clipped pace faster and flags overflow shots', () => {
    const plan = buildTableReadPlan([
      { id: 's1', sequence: 'seq01', durationS: 8, dialogue: [{ voiceRef: 'king', line: 'Show me the boy.' }] },
      { id: 's2', sequence: 'seq01', durationS: 2, dialogue: [{ voiceRef: 'elara', line: 'word '.repeat(30) }] },
      { id: 's3', sequence: 'seq02', durationS: 8, dialogue: [{ voiceRef: 'king', line: 'Wrong sequence.' }] },
    ], { sequence: 'seq01', dnaByCharacter: { king: KING_DNA } });
    expect(plan.lines).toHaveLength(2);
    expect(plan.perShot.find((p) => p.shotId === 's1')?.fit).toBe('ok');
    expect(plan.perShot.find((p) => p.shotId === 's2')?.fit).toBe('overflow');
    // clipped pace 3.0 w/s: 4 words -> ~1.33s
    expect(plan.lines[0].estimatedS).toBeLessThan(2);
  });

  it('attaches scanner flags incl DNA banish', () => {
    const plan = buildTableReadPlan([
      { id: 's1', sequence: 'seq01', durationS: 8, dialogue: [{ voiceRef: 'king', line: 'Please understand, mercy is not on file.' }] },
    ], { sequence: 'seq01', dnaByCharacter: { king: KING_DNA } });
    expect(plan.lines[0].flags.join(' ')).toMatch(/please|mercy/);
  });

  it('honors pause tags in estimates', () => {
    const plan = buildTableReadPlan([
      { id: 's1', sequence: 'seq01', durationS: 20, dialogue: [{ voiceRef: 'x', line: 'Wait. [pause: 2000ms] Go now.' }] },
    ], { sequence: 'seq01' });
    expect(plan.lines[0].estimatedS).toBeGreaterThanOrEqual(2);
  });
});

describe('dialogue_table_read tool', () => {
  let root: string; let client: Client; let server: Awaited<ReturnType<typeof buildServer>>;
  const recordOf = (res: unknown) => JSON.parse((res as { content: { text: string }[] }).content[0].text) as Record<string, any>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-read-'));
    const paths = studioPaths(root);
    await initStudio(paths);
    await filmCreate(paths, 'film_t', { title: 'T', logline: 'L', budgetUsd: 10 });
    await assetRegister(paths, 'film_t', {
      kind: 'character', assetId: 'char_king', descriptor: 'KING — registrar.',
      voice: 'clipped baritone.', acting: 'still, procedural.', dialogueDna: KING_DNA,
    });
    await assetRegister(paths, 'film_t', { kind: 'location', assetId: 'loc_door', descriptor: 'Cottage door.', geoBlock: 'DOOR center' });
    const geo = 'DOOR center; hearth left; camera south looking north';
    await shotCreate(paths, 'film_t', {
      id: 's1', sequence: 'seq01', action: 'The King stands in the doorway. Elara holds the hearth.',
      geoBlock: geo, refs: [{ assetId: 'char_king', role: 'character' }, { assetId: 'loc_door', role: 'location' }],
      camera: { lens: '35mm', move: 'static', reason: 'the room holds its breath' },
      audioBlock: { dialogue: [{ voiceRef: 'char_king', line: 'Show me the boy.' }] }, durationS: 8,
    });
    await shotCreate(paths, 'film_t', {
      id: 's2', sequence: 'seq01', action: 'Elara answers while the millrace runs.',
      geoBlock: geo, refs: [{ assetId: 'char_king', role: 'character' }, { assetId: 'loc_door', role: 'location' }],
      camera: { lens: '50mm', move: 'slow push-in', reason: 'her hands betray her' },
      audioBlock: { dialogue: [{ voiceRef: 'char_king', line: 'word '.repeat(30) }] }, durationS: 2,
    });
    // one real stem for s1
    await mkdir(join(root, 'films', 'film_t', 'audio'), { recursive: true });
    await exec('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-ar', '48000', '-ac', '1', join(root, 'films', 'film_t', 'audio', 's1_line_1.wav')]);
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });
  afterEach(async () => {
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('reports fit + unrendered stems without spending, then concats when stems exist', async () => {
    const r1 = await client.callTool({ name: 'dialogue_table_read', arguments: { film_id: 'film_t', sequence: 'seq01' } });
    expect((r1 as any).isError).not.toBe(true);
    const o1 = recordOf(r1);
    expect(o1.unrendered_count).toBe(1);
    expect(o1.table_read_path).toBeNull();
    expect(o1.per_shot.find((p: any) => p.shot_id === 's2').fit).toBe('overflow');
    expect(o1.total_cost_usd).toBe(0);

    await exec('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-ar', '48000', '-ac', '1', join(root, 'films', 'film_t', 'audio', 's2_line_1.wav')]);
    const r2 = await client.callTool({ name: 'dialogue_table_read', arguments: { film_id: 'film_t', sequence: 'seq01' } });
    const o2 = recordOf(r2);
    expect(o2.unrendered_count).toBe(0);
    expect(String(o2.table_read_path)).toContain('table_read_seq01.wav');
    expect((await stat(String(o2.table_read_path))).size).toBeGreaterThan(1000);
  });
});
