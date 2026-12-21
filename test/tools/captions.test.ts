// test/tools/captions.test.ts — Phase 2 caption tools: dialogue_transcribe
// (forced alignment against the known TTS script), captions_build (SRT +
// kinetic ASS), captions_verify (WER), film_caption (sidecar / burn-in).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { studioPaths } from '../../src/store/paths.js';
import { probeMedia } from '../../src/qa/critic.js';

const execFile = promisify(execFileCb);

describe('Caption Tools (transcribe / build / verify / caption)', () => {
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

  const LINE = 'We ride at dawn, my king.';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'fsm-captions-'));
    process.env.STUDIO_ROOT = root;
    server = buildServer({ studioRoot: root });
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);

    await rpc('film_create', { film_id: 'film_cap', title: 'Captions', logline: 'Test', budget_usd: 10 });
    await rpc('asset_register', {
      kind: 'location',
      asset_id: 'loc_hearth',
      descriptor: 'stone hearth hall',
      geo_block: 'hearth left',
    });
    const created = await rpc('shot_create', {
      id: 'seq01-shot01',
      sequence: 'seq01',
      action: 'Mara speaks by the hearth.',
      geo_block: 'hearth left',
      refs: [{ asset_id: 'loc_hearth', role: 'location' }],
      camera: { lens: '35mm', move: 'static', reason: 'dialogue' },
      duration_s: 4,
      audio_block: { dialogue: [{ line: LINE }] },
    });
    expect(created.isErr, created.text).toBe(false);
    const paths = studioPaths(root);
    await mkdir(paths.audioDir('film_cap'), { recursive: true });
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.6',
      '-ar', '48000', '-ac', '1', paths.audioPath('film_cap', 'seq01-shot01_line_1.wav'),
    ]);
  });

  afterEach(async () => {
    await Promise.all([client.close(), server.close()]);
    await rm(root, { recursive: true, force: true });
  });

  it('dialogue_transcribe aligns the known TTS script to the stem (WER 0, timings inside the stem)', async () => {
    const res = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01', line_index: 1 });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.engine).toBe('align');
    expect(res.data.script).toBe(LINE);
    expect(res.data.words.map((w: { word: string }) => w.word)).toEqual(['We', 'ride', 'at', 'dawn', 'my', 'king']);
    expect(res.data.wer_vs_script.wer).toBe(0);
    expect(res.data.duration_s).toBeCloseTo(1.6, 2);
    // Honest timing claim: the last word ends inside the stem.
    expect(res.data.last_word_end_s).toBeLessThanOrEqual(1.6 + 1e-6);
    expect(res.data.tail_gap_s).toBeLessThan(0.05);
    const saved = JSON.parse(await readFile(res.data.transcript_path, 'utf8'));
    expect(saved.words).toHaveLength(6);
  });

  it('dialogue_transcribe requires a script or a VLM-capable engine', async () => {
    const created = await rpc('shot_create', {
      id: 'seq01-shot02',
      sequence: 'seq01',
      action: 'Silent beat.',
      geo_block: 'hearth left',
      refs: [{ asset_id: 'loc_hearth', role: 'location' }],
      camera: { lens: '35mm', move: 'static', reason: 'beat' },
      duration_s: 2,
    });
    const paths = studioPaths(root);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1.0',
      '-ar', '48000', '-ac', '1', paths.audioPath('film_cap', 'seq01-shot02_line_1.wav'),
    ]);
    const res = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot02', engine: 'align' });
    expect(res.isErr).toBe(true);
    expect(res.text).toContain('script');
  });

  it('dialogue_transcribe never reports WER 0 off a silent stem (uniform fallback is flagged)', async () => {
    const paths = studioPaths(root);
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:duration=1.0',
      paths.audioPath('film_cap', 'seq01-shot01_line_1.wav'),
    ]);
    const res = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01', engine: 'align' });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.speech_detected).toBe(false);
    expect(res.data.wer_vs_script).toBeNull();
    expect(res.data.warning).toContain('no_speech_detected');
    // The uniform fallback is never persisted: captions_verify could not
    // otherwise tell it apart from a real WER-0 transcript.
    expect(res.data.transcript_path).toBeNull();
  });

  it('captions_build rejects non-finite inline words instead of emitting NaN captions', async () => {
    const res = await rpc('captions_build', {
      film_id: 'film_cap',
      words: [{ word: 'x', start_s: Number.POSITIVE_INFINITY, end_s: 1 }],
    });
    expect(res.isErr).toBe(true);
  });

  it('captions_build rejects a malformed transcript instead of emitting NaN captions', async () => {
    const paths = studioPaths(root);
    const badPath = join(paths.audioDir('film_cap'), 'bad_words.json');
    await writeFile(badPath, JSON.stringify({ words: [{ word: 'x' }] }), 'utf8');
    const res = await rpc('captions_build', { film_id: 'film_cap', transcript_path: badPath });
    expect(res.isErr).toBe(true);
    expect(res.text).toContain('invalid word');
  });

  it('captions_build writes word-timed SRT and kinetic ASS from a transcript', async () => {
    const t = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01' });
    expect(t.isErr, t.text).toBe(false);

    const res = await rpc('captions_build', {
      film_id: 'film_cap',
      transcript_path: t.data.transcript_path,
      name: 'seq01-shot01',
      title_hook: 'THE SNOW REMEMBERS',
    });
    expect(res.isErr, res.text).toBe(false);
    const srt = await readFile(res.data.srt_path, 'utf8');
    expect(srt).toContain('-->');
    expect(srt).toContain('We ride');
    const ass = await readFile(res.data.ass_path, 'utf8');
    expect(ass).toContain('[Script Info]');
    expect(ass).toContain('THE SNOW REMEMBERS');
    expect(ass).toContain('Kinetic');
  });

  it('captions_verify reports WER against the known TTS text', async () => {
    const t = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01' });
    const ok = await rpc('captions_verify', { reference: LINE, transcript_path: t.data.transcript_path });
    expect(ok.isErr, ok.text).toBe(false);
    expect(ok.data.passed).toBe(true);
    expect(ok.data.wer).toBe(0);

    const bad = await rpc('captions_verify', { reference: 'We walk at noon, my queen.', transcript_path: t.data.transcript_path });
    expect(bad.isErr, bad.text).toBe(false);
    expect(bad.data.passed).toBe(false);
    expect(bad.data.wer).toBeGreaterThan(0);
  });

  it('film_caption writes an SRT sidecar next to the video', async () => {
    const t = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01' });
    const paths = studioPaths(root);
    const videoPath = join(paths.rendersDir('film_cap'), 'cut.mp4');
    await mkdir(paths.rendersDir('film_cap'), { recursive: true });
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath,
    ]);

    const res = await rpc('film_caption', {
      film_id: 'film_cap',
      video_path: videoPath,
      transcript_path: t.data.transcript_path,
      mode: 'sidecar',
    });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.mode).toBe('sidecar');
    const srt = await readFile(res.data.srt_path, 'utf8');
    expect(srt).toContain('-->');
    expect((await stat(res.data.srt_path)).isFile()).toBe(true);
  });

  it('film_caption burns kinetic captions into the video with ffmpeg', async () => {
    const t = await rpc('dialogue_transcribe', { film_id: 'film_cap', shot_id: 'seq01-shot01' });
    const paths = studioPaths(root);
    const videoPath = join(paths.rendersDir('film_cap'), 'cut_burn.mp4');
    await mkdir(paths.rendersDir('film_cap'), { recursive: true });
    await execFile('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size:320x180:rate=24:duration=1.2'.replace('size:', 'size='),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath,
    ]);

    const res = await rpc('film_caption', {
      film_id: 'film_cap',
      video_path: videoPath,
      transcript_path: t.data.transcript_path,
      mode: 'burn',
    });
    expect(res.isErr, res.text).toBe(false);
    expect(res.data.mode).toBe('burn');
    expect(res.data.output_path).not.toBe(videoPath);
    const probe = await probeMedia(res.data.output_path);
    expect(probe.exists).toBe(true);
    expect(probe.hasVideo).toBe(true);
    expect((await stat(res.data.output_path)).size).toBeGreaterThan(1000);
  }, 20_000);
});
