// test/tools/contract.test.ts — qc_lint_shot and project_get_manifest: the
// deterministic contract layer Sim MCP grades against (no model calls).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { writeJsonAtomic } from '../../src/store/fs.js';

describe('Contract tools (qc_lint_shot, project_get_manifest)', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;

  async function rpc(name: string, args: Record<string, unknown>) {
    const res = await client.callTool({ name, arguments: args });
    const isErr = (res as { isError?: boolean }).isError === true;
    const text = (res as { content: Array<{ text: string }> }).content[0].text;
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* plain error text */ }
    return { isErr, text, data };
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-contract-'));
    process.env.STUDIO_ROOT = root;
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    await rpc('film_create', { film_id: 'film_c', title: 'Contract', logline: 'test', budget_usd: 10 });
    await rpc('asset_register', { kind: 'character', asset_id: 'char_e', descriptor: 'a woman in grey', voice: 'low alto, measured', acting: 'still' });
    await rpc('asset_register', { kind: 'location', asset_id: 'loc_h', descriptor: 'stone hall', geo_block: 'hearth left' });
    const shot = await rpc('shot_create', {
      film_id: 'film_c', id: 'seq01-shot01', sequence: 'seq01', action: 'Elara lifts the scale.',
      geo_block: 'hearth left',
      refs: [{ asset_id: 'char_e', role: 'character' }, { asset_id: 'loc_h', role: 'location' }],
      camera: { lens: '50mm', move: 'static', framing: 'close_up', reason: 'hold' },
      duration_s: 3,
      audio_block: { dialogue: [{ line: 'It answers to me.' }] },
    });
    expect(shot.isErr, shot.text).toBe(false);
  });

  afterEach(async () => {
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('flags a speaking shot whose character has no enrolled voice lock, then passes once enrolled', async () => {
    const before = await rpc('qc_lint_shot', { film_id: 'film_c', shot_id: 'seq01-shot01' });
    expect(before.isErr, before.text).toBe(false);
    expect(before.data.ok).toBe(false);
    expect(before.data.errors.join('\n')).toMatch(/voice_lock_missing/);

    const paths = studioPaths(root);
    await mkdir(paths.assetDir('film_c', 'characters', 'char_e'), { recursive: true });
    await writeFile(
      join(paths.assetDir('film_c', 'characters', 'char_e'), 'voice_profile.json'),
      JSON.stringify({ persona: 'Charon', provider: 'google', lockedAt: '2026-12-21T00:00:00Z' }),
      'utf8',
    );

    const after = await rpc('qc_lint_shot', { film_id: 'film_c', shot_id: 'seq01-shot01' });
    expect(after.data.ok).toBe(true);
    expect(after.data.normalized_contract.dialogue[0].voice_lock_verified).toBe(true);
  });

  it('lints a raw contract: rejects stuffed negatives and conflicting moves, normalizes exclusions', async () => {
    const res = await rpc('qc_lint_shot', {
      contract: {
        action: 'hero turns',
        camera: { move: 'dolly_in and pan left' },
        refs: [{ asset_id: 'char_e', role: 'character' }],
        negative_prompt: 'extra fingers, deformed face, bad hands',
        exclusions: ['subtitles', 'extra fingers'],
      },
    });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.ok).toBe(false);
    expect(res.data.errors.join('\n')).toMatch(/conflicting_camera_moves/);
    expect(res.data.errors.join('\n')).toMatch(/negative_prompt_stuffed/);
    expect(res.data.normalized_contract.exclusions).toEqual(['subtitles']);
    expect(res.data.warnings.join('\n')).toMatch(/exclusions_rejected/);
  });

  it('exports a manifest with honest capability flags and resolved clips', async () => {
    const paths = studioPaths(root);
    await mkdir(paths.audioDir('film_c'), { recursive: true });
    await writeFile(paths.audioPath('film_c', 'seq01-shot01_line_1.wav'), Buffer.from('RIFF-fake'), 'utf8');
    await writeJsonAtomic(paths.jobsPath('film_c'), [
      {
        job_id: 'job_c1', shot_id: 'seq01-shot01', lane: 'vultr', status: 'completed',
        submitted_ts: '2026-12-20T00:00:00Z', prompt_version: 'v1',
        qc_verdict: 'kept', qc_score: 10, qc_method: 'signal+vlm', qc_issues: [],
      },
    ]);

    const res = await rpc('project_get_manifest', { film_id: 'film_c' });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.project_id).toBe('film_c');
    expect(res.data.capabilities).toMatchObject({
      voice_lock: true,
      voice_synthesis_lock: false,
      exclusions_allowlist: true,
      qc_lint: true,
    });
    expect(res.data.voice_lock_ids).toEqual([]);
    expect(res.data.clips).toHaveLength(1);
    expect(res.data.clips[0]).toMatchObject({ shot_id: 'seq01-shot01', job_id: 'job_c1', verdict: 'kept' });
    expect(res.data.audio_stems.map((s: { name: string }) => s.name)).toEqual(['seq01-shot01_line_1.wav']);
    expect(res.data.shots[0].selected_take).toBe('job_c1');
    expect(res.data.assets.map((a2: { asset_id: string }) => a2.asset_id)).toEqual(['char_e', 'loc_h']);
  });
});
