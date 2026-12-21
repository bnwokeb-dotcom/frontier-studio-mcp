// test/tools/voice.test.ts — Voice Bible tools: enroll, list, verify, and the
// lint gate that refuses a speaking shot with no enrolled lock.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';

const execFile = promisify(execFileCb);

describe('Voice Bible tools', () => {
  let root: string;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildServer>>;
  let wav: string;

  async function rpc(name: string, args: Record<string, unknown>) {
    const res = await client.callTool({ name, arguments: args });
    const isErr = (res as { isError?: boolean }).isError === true;
    const text = (res as { content: Array<{ text: string }> }).content[0].text;
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* plain error text */ }
    return { isErr, text, data };
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-voice-'));
    process.env.STUDIO_ROOT = root;
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    await rpc('film_create', { film_id: 'film_v', title: 'Voice', logline: 'test', budget_usd: 10 });
    await rpc('asset_register', {
      kind: 'character', asset_id: 'char_e', descriptor: 'a woman in grey',
      voice: 'low alto, measured', acting: 'still and watchful',
    });
    await rpc('asset_register', { kind: 'location', asset_id: 'loc_h', descriptor: 'stone hall', geo_block: 'hearth left' });
    const paths = studioPaths(root);
    await mkdir(paths.audioDir('film_v'), { recursive: true });
    wav = paths.audioPath('film_v', 'ref.wav');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2',
      '-ar', '48000', '-ac', '1', wav,
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('enrolls a versioned lock, lists it as active, and verifies the reference stem', async () => {
    const first = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    expect(first.isErr, first.text).toBe(false);
    expect(first.data.voice_lock_id).toMatch(/^vl_[0-9a-f]{8}_1$/);
    expect(first.data.version).toBe(1);
    expect(first.data.reused).toBe(false);
    expect(first.data.reference_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.data.warnings.join()).toMatch(/reference_duration_outside_10_30s/);

    // Same sample + same config: a no-op, not a new version.
    const second = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    expect(second.data.reused).toBe(true);
    expect(second.data.version).toBe(1);
    expect(second.data.voice_lock_id).toBe(first.data.voice_lock_id);

    // A different delivery profile is a new lock version with a distinct id.
    const third = await rpc('voice_enroll_character', {
      film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav,
      delivery_profile: { emotion: 'grief' },
    });
    expect(third.data.version).toBe(2);
    expect(third.data.voice_lock_id).not.toBe(first.data.voice_lock_id);
    expect(third.data.reused).toBe(false);

    const list = await rpc('voice_list_locks', { film_id: 'film_v', character_id: 'char_e' });
    expect(list.data.count).toBe(2);
    expect(list.data.locks.filter((l: { active: boolean }) => l.active)).toHaveLength(1);
    expect(list.data.locks.find((l: { active: boolean }) => l.active).version).toBe(2);

    // sha256 verification proves a file IS the enrolled reference (or names the
    // mismatch). It cannot prove a synthesized line sounds like the character.
    const verify = await rpc('voice_verify_asset', { film_id: 'film_v', character_id: 'char_e', audio_path: first.data.reference_audio_path, voice_lock_id: first.data.voice_lock_id });
    expect(verify.data.lock_found).toBe(true);
    expect(verify.data.lock_active).toBe(false);
    expect(verify.data.sha_matches_reference).toBe(true);
    expect(verify.data.duration_matches_reference).toBe(true);
    expect(verify.data.verified).toBe(true);
  });

  it('names a mismatch instead of passing a different stem', async () => {
    const enrolled = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    const paths = studioPaths(root);
    const other = paths.audioPath('film_v', 'other.wav');
    await execFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', '-ar', '48000', '-ac', '1', other]);

    const verify = await rpc('voice_verify_asset', { film_id: 'film_v', character_id: 'char_e', audio_path: other, voice_lock_id: enrolled.data.voice_lock_id });
    expect(verify.data.sha_matches_reference).toBe(false);
    expect(verify.data.verified).toBe(false);

    // A different stem is not the reference, even when the duration matches.
    expect(verify.data.duration_matches_reference).toBe(true);

    const unknown = await rpc('voice_verify_asset', { film_id: 'film_v', character_id: 'char_e', audio_path: other, voice_lock_id: 'vl_does_not_exist' });
    expect(unknown.data.lock_found).toBe(false);
    expect(unknown.data.verified).toBe(false);
  });

  it('refuses enrollment for an unregistered character', async () => {
    const res = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_ghost', reference_audio_path: wav });
    expect(res.isErr).toBe(true);
    expect(res.text).toContain('not registered');
  });

  it('the shot lint gate passes only with an enrolled lock', async () => {
    await rpc('shot_create', {
      film_id: 'film_v', id: 'seq01-shot01', sequence: 'seq01', action: 'Elara speaks.', geo_block: 'hearth left',
      refs: [{ asset_id: 'char_e', role: 'character' }, { asset_id: 'loc_h', role: 'location' }],
      camera: { lens: '50mm', move: 'static', reason: 'hold' }, duration_s: 3,
      audio_block: { dialogue: [{ line: 'It answers to me.' }] },
    });

    const before = await rpc('qc_lint_shot', { film_id: 'film_v', shot_id: 'seq01-shot01' });
    expect(before.data.ok).toBe(false);

    await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    const after = await rpc('qc_lint_shot', { film_id: 'film_v', shot_id: 'seq01-shot01' });
    expect(after.data.ok, JSON.stringify(after.data.errors)).toBe(true);
    expect(after.data.normalized_contract.dialogue[0].voice_lock_verified).toBe(true);
  });

  it('refuses a clipping reference and leaves no temp file behind', async () => {
    const paths = studioPaths(root);
    const loud = paths.audioPath('film_v', 'loud.wav');
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2',
      '-af', 'volume=20', '-ar', '48000', '-ac', '1', loud,
    ]);
    const res = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: loud });
    expect(res.isErr).toBe(true);
    expect(res.text).toMatch(/clips/);
    const leftovers = (await readdir(paths.assetDir('film_v', 'characters', 'char_e'))).filter((f) => f.includes('.voice_ref_tmp_'));
    expect(leftovers).toEqual([]);
  });

  it('treats a config with the same keys in another order as the same lock', async () => {
    const a = await rpc('voice_enroll_character', {
      film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav,
      delivery_profile: { pace: 'slow', emotion: 'grief' },
    });
    const b = await rpc('voice_enroll_character', {
      film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav,
      delivery_profile: { emotion: 'grief', pace: 'slow' },
    });
    expect(a.data.version).toBe(1);
    expect(b.data.reused).toBe(true);
    expect(b.data.version).toBe(1);
  });

  it('never reuses a lock whose reference file has vanished', async () => {
    const first = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    await rm(first.data.reference_audio_path);
    const second = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    expect(second.data.reused).toBe(false);
    expect(second.data.version).toBe(2);
  });

  it('fails loudly on a corrupt Voice Bible instead of silently resetting it', async () => {
    const paths = studioPaths(root);
    const biblePath = join(paths.assetDir('film_v', 'characters', 'char_e'), 'voice_bible.json');
    await mkdir(join(paths.assetDir('film_v', 'characters', 'char_e')), { recursive: true });
    await writeFile(biblePath, '{ not json', 'utf8');
    const res = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    expect(res.isErr).toBe(true);
    // untouched on disk
    expect(await readFile(biblePath, 'utf8')).toBe('{ not json');
  });

  it('synthesizes a line only through a verified lock, bills it and registers the stem', async () => {
    vi.stubEnv('STUDIO_LIVE', '1');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const enrolled = await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });

    const fetched: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      fetched.push(String(url));
      return new Response(
        JSON.stringify({ audioContent: Buffer.from('FAKE-WAV-BYTES').toString('base64') }),
        { status: 200 },
      );
    });

    const res = await rpc('voice_synthesize_line', {
      film_id: 'film_v', character_id: 'char_e', text: 'It answers to me.', line_id: 'l1',
    });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.voice_lock_verified).toBe(true);
    expect(res.data.voice_lock_id).toBe(enrolled.data.voice_lock_id);
    expect(fetched[0]).toContain('texttospeech.googleapis.com');

    const manifest = await rpc('project_get_manifest', { film_id: 'film_v' });
    expect(manifest.data.voice_lock_ids).toContain(enrolled.data.voice_lock_id);
    expect(manifest.data.capabilities.voice_synthesis_lock).toBe(true);
    expect(manifest.data.artifacts.some((a: { asset_id: string }) => a.asset_id === res.data.artifact_id)).toBe(true);

    // A second synthesis of the same line never overwrites the first stem.
    const again = await rpc('voice_synthesize_line', {
      film_id: 'film_v', character_id: 'char_e', text: 'It answers to me.', line_id: 'l1',
    });
    expect(again.data.audio_path).not.toBe(res.data.audio_path);
  });

  it('creates the audio dir on a fresh film instead of failing after the billed call', async () => {
    vi.stubEnv('STUDIO_LIVE', '1');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    await rpc('voice_enroll_character', { film_id: 'film_v', character_id: 'char_e', reference_audio_path: wav });
    const paths = studioPaths(root);
    await rm(paths.audioDir('film_v'), { recursive: true, force: true });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ audioContent: Buffer.from('FAKE-WAV-BYTES').toString('base64') }), { status: 200 }),
    );
    const res = await rpc('voice_synthesize_line', { film_id: 'film_v', character_id: 'char_e', text: 'Hello.' });
    expect(res.isErr, res.text).toBe(false);
  });

  it('refuses to synthesize without an enrolled lock, before any network call', async () => {
    vi.stubEnv('STUDIO_LIVE', '1');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('network touched');
    });
    const res = await rpc('voice_synthesize_line', { film_id: 'film_v', character_id: 'char_e', text: 'x' });
    expect(res.isErr).toBe(true);
    expect(res.text).toMatch(/no Voice Bible/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
