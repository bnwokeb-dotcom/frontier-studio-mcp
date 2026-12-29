// test/tools/adc_lanes.test.ts — ADC-only production routing: with no
// GEMINI_API_KEY / VULTR_INFERENCE_API_KEY, audio auto-selects the Vertex TTS
// lane and video auto-selects the Omni ADC lane; studio_doctor reports the truth.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server.js';
import { REAL_PNG_BYTES } from '../fixtures/real_png.js';

const execFile = promisify(execFileCb);

const OMNI_URL = 'https://aiplatform.googleapis.com/v1beta1/projects/test-proj/locations/global/interactions';
const PCM = Buffer.from([0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80]);
const PCM_B64 = PCM.toString('base64');
const TTS_JSON = JSON.stringify({
  candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: PCM_B64 } }] } }],
});

/** Minimal valid 48kHz stereo 16-bit RIFF/WAVE (0.5s) for the Lyria :predict mock. */
const LYRIA_WAV = (() => {
  const dataSize = 48000 * 2 * 2 * 0.5;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(48000, 24);
  buf.writeUInt32LE(48000 * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 44; i < buf.length; i += 2) buf.writeInt16LE(((i * 37) % 2000) - 1000, i);
  return buf;
})();

interface Call { url: string; method?: string; auth?: string; body?: string }
let calls: Call[] = [];
let root: string;
let adcPath: string;
let client: Client;
let server: ReturnType<typeof buildServer>;

function installAdcFetch() {
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    calls.push({ url, method: init?.method, auth: init?.headers?.authorization, body: init?.body });
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-adc', expires_in: 3600 }), { status: 200 });
    }
    if (url.endsWith(':generateContent')) {
      return new Response(TTS_JSON, { status: 200 });
    }
    if (url.endsWith(':predict')) {
      return new Response(JSON.stringify({ predictions: [{ bytesBase64Encoded: LYRIA_WAV.toString('base64') }] }), { status: 200 });
    }
    if (url === OMNI_URL && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'int_omni_1', status: 'pending' }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${init?.method ?? 'GET'} ${url}`);
  });
}

function rpc(name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args });
}
const isError = (res: unknown) => (res as { isError?: boolean }).isError === true;
const textOf = (res: unknown) => (res as { content: { text: string }[] }).content[0].text;
const recordOf = (res: unknown) => JSON.parse(textOf(res)) as Record<string, unknown>;

async function ledgerLines(filmId: string): Promise<Record<string, unknown>[]> {
  const raw = await readFile(join(root, 'films', filmId, 'ledger.jsonl'), 'utf8');
  return raw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
}

async function rpcOk(name: string, args: Record<string, unknown>) {
  const res = await rpc(name, args);
  expect(isError(res), textOf(res)).toBe(false);
  return res;
}

async function makeRefWav(dest: string) {
  await execFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-ar', '48000', '-ac', '1', dest]);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fsm-adc-lanes-'));
  calls = [];
  adcPath = join(root, 'adc.json');
  await writeFile(
    adcPath,
    JSON.stringify({ type: 'authorized_user', client_id: 'cid', client_secret: 'csec', refresh_token: 'rtok' }),
  );
  vi.stubEnv('STUDIO_ROOT', root);
  vi.stubEnv('STUDIO_LIVE', '1');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('VULTR_INFERENCE_API_KEY', '');
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', adcPath);
  vi.stubEnv('GCP_PROJECT_ID', 'test-proj');
  installAdcFetch();

  server = buildServer({ studioRoot: root });
  client = new Client({ name: 'test-adc-lanes', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all([client.close(), server.close()]);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('ADC-only TTS routing', () => {
  it('dialogue_render auto-selects the Vertex lane when GEMINI_API_KEY is absent, ledgers "vertex", and writes a valid WAV', async () => {
    await rpcOk('film_create', { film_id: 'film_adc', title: 'ADC', logline: 'ADC lanes', budget_usd: 5 });
    await rpcOk('asset_register', {
      kind: 'location', asset_id: 'loc_ridge', descriptor: 'Wind-scoured ridge at dusk', geo_block: 'ridge center',
    });
    await rpcOk('shot_create', {
      film_id: 'film_adc', id: 'shot_1', sequence: 'seq01', action: 'Mara looks to the ridge.',
      geo_block: 'ridge center', refs: [{ asset_id: 'loc_ridge', role: 'location' }],
      camera: { lens: '50mm', move: 'static', reason: 'reaction' },
      audio_block: { dialogue: [{ line: 'We ride at dawn.' }] }, duration_s: 5,
    });

    const res = await rpcOk('dialogue_render', { film_id: 'film_adc', shot_id: 'shot_1' });
    const out = recordOf(res);
    const lines = out.lines as Array<{ audio_path: string; line: string }>;
    expect(lines).toHaveLength(1);

    const ttsCall = calls.find((c) => c.url.endsWith(':generateContent'));
    expect(ttsCall).toBeTruthy();
    expect(ttsCall!.url).toContain('test-proj');
    expect(ttsCall!.url).toContain('gemini-2.5-flash-preview-tts');
    expect(ttsCall!.auth).toBe('Bearer tok-adc');
    expect(calls.some((c) => c.url.includes('texttospeech.googleapis.com'))).toBe(false);

    const ledger = await ledgerLines('film_adc');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ tool: 'dialogue_render', lane: 'vertex' });

    const wav = await readFile(lines[0].audio_path);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.length).toBe(44 + PCM.length);
  });

  it('voice_synthesize_line defaults to the Vertex lane when the lock does not pin a provider', async () => {
    await rpcOk('film_create', { film_id: 'film_v2', title: 'Voice', logline: 'ADC voice', budget_usd: 5 });
    await rpcOk('asset_register', {
      kind: 'character', asset_id: 'mara', descriptor: 'A weathered trawler captain', voice: 'low gravel', acting: 'still',
    });
    const wav = join(root, 'ref.wav');
    await makeRefWav(wav);
    const enrolled = recordOf(await rpcOk('voice_enroll_character', {
      film_id: 'film_v2', character_id: 'mara', reference_audio_path: wav,
    }));

    const res = await rpcOk('voice_synthesize_line', {
      film_id: 'film_v2', character_id: 'mara', text: 'It answers to me.', line_id: 'l1',
    });
    const out = recordOf(res);
    expect(out.lane).toBe('vertex');
    expect(out.voice_lock_verified).toBe(true);
    expect(out.voice_lock_id).toBe(enrolled.voice_lock_id);

    const ttsCall = calls.find((c) => c.url.endsWith(':generateContent'));
    expect(ttsCall).toBeTruthy();
    expect(calls.some((c) => c.url.includes('texttospeech.googleapis.com'))).toBe(false);
    const ledger = await ledgerLines('film_v2');
    expect(ledger[0]).toMatchObject({ tool: 'voice_synthesize_line', lane: 'vertex' });
  });

  it('accepts an explicit lane:"vertex" even when GEMINI_API_KEY is present', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    await rpcOk('film_create', { film_id: 'film_v3', title: 'Voice', logline: 'explicit', budget_usd: 5 });
    await rpcOk('asset_register', {
      kind: 'character', asset_id: 'mara', descriptor: 'A weathered trawler captain', voice: 'low gravel', acting: 'still',
    });
    const wav = join(root, 'ref.wav');
    await makeRefWav(wav);
    await rpcOk('voice_enroll_character', { film_id: 'film_v3', character_id: 'mara', reference_audio_path: wav });
    const res = await rpcOk('voice_synthesize_line', {
      film_id: 'film_v3', character_id: 'mara', text: 'Explicit vertex.', lane: 'vertex',
    });
    expect(recordOf(res).lane).toBe('vertex');
    expect(calls.some((c) => c.url.endsWith(':generateContent'))).toBe(true);
    expect(calls.some((c) => c.url.includes('texttospeech.googleapis.com'))).toBe(false);
  });
});

describe('ADC-only video default lane', () => {
  async function seedShot(filmId: string) {
    await rpcOk('film_create', { film_id: filmId, title: 'ADC Film', logline: 'ADC', budget_usd: 10 });
    await rpcOk('film_set_active', { film_id: filmId });
    await rpcOk('asset_register', {
      kind: 'location', asset_id: 'ridge', descriptor: 'A wind-scoured basalt ridge above a black sea',
      geo_block: 'RIDGE = center; sea frame-RIGHT',
    });
    await rpcOk('asset_register', {
      kind: 'character', asset_id: 'mara', descriptor: 'A weathered trawler captain, mid-50s',
      voice: 'low, gravel, unhurried', acting: 'still until spoken to',
    });
    await mkdir(join(root, 'films', filmId, 'refs'), { recursive: true });
    await writeFile(join(root, 'films', filmId, 'refs', 'plate.png'), REAL_PNG_BYTES);
    await rpcOk('asset_image', { film_id: filmId, asset_id: 'ridge', image_path: 'refs/plate.png' });
    await rpcOk('sequence_lock_geo', { film_id: filmId, sequence: 'seq_night', geo_block: 'RIDGE = center; sea frame-RIGHT' });
    await rpcOk('shot_create', {
      film_id: filmId, id: 's1', sequence: 'seq_night',
      action: 'Mara stops at the ridge, breath fogging. She looks back once.',
      geo_block: 'RIDGE = center; sea frame-RIGHT',
      refs: [{ asset_id: 'mara', role: 'character' }, { asset_id: 'ridge', role: 'location' }],
      camera: { lens: '35mm', move: 'slow push-in', reason: 'closing on the choice' },
      audio_block: { dialogue: [{ voice_ref: 'mara', line: "Don't move." }], sfx: 'wind' },
      duration_s: 8,
    });
  }

  it('render_shot auto-selects omni (ADC) when VULTR_INFERENCE_API_KEY is absent and ledgers/jobs "omni"', async () => {
    await seedShot('film_adc_video');
    const res = await rpcOk('render_shot', { film_id: 'film_adc_video', shot_id: 's1' });
    const out = recordOf(res);
    expect(out.job_id).toBe('int_omni_1');
    expect(out.status).toBe('pending');
    expect(out.estimated_cost_usd).toBe(0.556); // 5792 tok/s × 8s × $12/1M @ 720p

    const omniCall = calls.find((c) => c.url === OMNI_URL);
    expect(omniCall).toBeTruthy();
    expect(omniCall!.auth).toBe('Bearer tok-adc');
    expect(calls.some((c) => c.url.includes('api.vultr.com'))).toBe(false);

    const ledger = await ledgerLines('film_adc_video');
    expect(ledger[0]).toMatchObject({ tool: 'render_shot', lane: 'omni', job_id: 'int_omni_1' });
    const jobs = JSON.parse(await readFile(join(root, 'films', 'film_adc_video', 'jobs.json'), 'utf8')) as Array<Record<string, unknown>>;
    expect(jobs[0]).toMatchObject({ job_id: 'int_omni_1', lane: 'omni', shot_id: 's1' });
  });
});

describe('studio_doctor lane truth', () => {
  it('reports vertex TTS + omni ADC as ready without nagging about Vultr', async () => {
    const doc = recordOf(await rpcOk('studio_doctor', {}));
    const lanes = doc.lanes as Record<string, unknown>;
    expect(lanes.tts_lane).toBe('vertex');
    expect(lanes.tts_ready).toBe(true);
    expect(lanes.vertex_tts).toBe(true);
    expect(lanes.video_lane).toBe('omni');
    expect(lanes.video_lane_ready).toBe(true);
    expect(lanes.omni_adc).toBe(true);
    expect(lanes.music_lane).toBe('lyria');
    expect(lanes.music_ready).toBe(true);
    const recs = (doc.recommendations as string[]).join('\n');
    expect(recs).not.toMatch(/VULTR_INFERENCE_API_KEY/);
    expect(recs).not.toMatch(/Lyria/);
  });

  it('reports no TTS/video lane when neither API key nor ADC is configured', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '');
    vi.stubEnv('GCP_PROJECT_ID', '');
    vi.stubEnv('VULTR_INFERENCE_API_KEY', '');
    const doc = recordOf(await rpcOk('studio_doctor', {}));
    const lanes = doc.lanes as Record<string, unknown>;
    expect(lanes.tts_lane).toBe('none');
    expect(lanes.tts_ready).toBe(false);
    expect(lanes.vertex_tts).toBe(false);
    expect(lanes.video_lane).toBe('none');
    expect(lanes.video_lane_ready).toBe(false);
    expect(lanes.omni_adc).toBe(false);
    expect(lanes.music_lane).toBe('none');
    expect(lanes.music_ready).toBe(false);
    const recs = (doc.recommendations as string[]).join('\n');
    expect(recs).toMatch(/VULTR_INFERENCE_API_KEY/);
    expect(recs).toMatch(/GEMINI_API_KEY/);
    expect(recs).toMatch(/Lyria/);
  });
});

describe('ADC-only music lane (music_bridge_dispatch engine=lyria)', () => {
  it('generates 48kHz WAV stems over ADC, ledgers lane "lyria", skips vacuum_silence, and score_arrange_dynamic mixes them', async () => {
    await rpcOk('film_create', { film_id: 'film_music', title: 'Score', logline: 'ADC score', budget_usd: 5 });
    await rpcOk('asset_register', {
      kind: 'location', asset_id: 'loc_ridge', descriptor: 'Wind-scoured ridge at dusk', geo_block: 'ridge center',
    });
    for (const [id, dur] of [['s_calm', 2], ['s_epic', 2]] as const) {
      await rpcOk('shot_create', {
        film_id: 'film_music', id, sequence: 'seq01', action: 'Mara faces the ridge.',
        geo_block: 'ridge center', refs: [{ asset_id: 'loc_ridge', role: 'location' }],
        camera: { lens: '50mm', move: 'static', reason: 'reaction' }, duration_s: dur,
      });
    }

    const res = await rpcOk('music_bridge_dispatch', {
      film_id: 'film_music',
      theme_melody: 'low mournful cello motif in D minor',
      states: ['felt_whisper', 'creeping_dread', 'epic_swell', 'vacuum_silence'],
      engine: 'lyria',
    });
    const out = recordOf(res);
    expect(out.engine).toBe('lyria');
    expect(out.lane).toBe('lyria');
    expect(out.total_cost_usd).toBe(0.18);
    const specs = out.specs as Array<Record<string, unknown>>;
    expect(specs).toHaveLength(4);
    expect(specs.filter((s) => s.generated === true)).toHaveLength(3);
    expect(specs.find((s) => s.state === 'vacuum_silence')).toMatchObject({ generated: false });

    const predictCalls = calls.filter((c) => c.url.endsWith(':predict'));
    expect(predictCalls).toHaveLength(3);
    expect(predictCalls[0].url).toContain('lyria-002');
    expect(predictCalls[0].auth).toBe('Bearer tok-adc');
    expect(calls.some((c) => c.url === OMNI_URL)).toBe(false);

    const ledger = await ledgerLines('film_music');
    expect(ledger).toHaveLength(3);
    expect(ledger.every((l) => l.tool === 'music_bridge_dispatch' && l.lane === 'lyria' && l.verdict === 'kept')).toBe(true);

    const stemsDir = out.stems_dir as string;
    const feltWav = await readFile(join(stemsDir, 'felt_whisper.wav'));
    expect(feltWav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(feltWav.equals(LYRIA_WAV)).toBe(true);

    const score = recordOf(await rpcOk('score_arrange_dynamic', {
      film_id: 'film_music', stems_dir: stemsDir,
      shots: [{ shot_id: 's_calm', state: 'felt_whisper' }, { shot_id: 's_epic', state: 'epic_swell' }],
    }));
    const shots = score.shots as Array<{ state: string; active_stems: string[] }>;
    expect(shots[0].active_stems).toEqual(['felt_whisper.wav']);
    expect(shots[1].active_stems).toEqual(expect.arrayContaining(['felt_whisper.wav', 'creeping_dread.wav', 'epic_swell.wav']));
    expect(await readFile(score.score_audio_path as string)).toBeTruthy();
  });
});
