// test/lanes/lyria.test.ts — Lyria music lane over ADC (Vertex AI predict +
// authorized_user OAuth2, returns a 48kHz stereo RIFF WAV).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LyriaMusicLane, LYRIA_CLIP_USD, LYRIA_CLIP_SECONDS, LYRIA_MODEL, wavDurationSeconds } from '../../src/lanes/lyria.js';
import type { FetchLike } from '../../src/lanes/types.js';

const ok = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
});

/** Minimal valid 48kHz stereo 16-bit RIFF/WAVE with `frames` sample frames. */
function makeWav(frames = 4800): Buffer {
  const channels = 2;
  const sampleRate = 48000;
  const bits = 16;
  const dataSize = frames * channels * (bits / 8);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * (bits / 8), 28);
  buf.writeUInt16LE(channels * (bits / 8), 32);
  buf.writeUInt16LE(bits, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

describe('LyriaMusicLane (ADC Lyria via Vertex predict)', () => {
  let dir: string;
  let adcPath: string;
  const wav = makeWav(48000); // 1.0s @ 48kHz stereo 16-bit
  const wavB64 = wav.toString('base64');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fsm-lyria-'));
    adcPath = join(dir, 'adc.json');
    await writeFile(
      adcPath,
      JSON.stringify({ type: 'authorized_user', client_id: 'cid', client_secret: 'csec', refresh_token: 'rtok' }),
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const cfg = (extra: Record<string, unknown> = {}) => ({
    studioRoot: dir,
    vertexLocation: 'us-central1',
    studioLive: true,
    ...extra,
  });

  it('refuses with AUTH naming GCP_PROJECT_ID / GOOGLE_APPLICATION_CREDENTIALS when missing', () => {
    expect(() => LyriaMusicLane.fromConfig(cfg(), undefined, {})).toThrow(/GCP_PROJECT_ID is not set/);
    expect(() =>
      LyriaMusicLane.fromConfig(cfg(), undefined, { GCP_PROJECT_ID: 'p1' }),
    ).toThrow(/GOOGLE_APPLICATION_CREDENTIALS is not set/);
  });

  it('calls Vertex predict with ADC Bearer token, prompt + negative prompt, and returns the WAV bytes', async () => {
    const calls: Array<{ url: string; auth?: string; body?: Record<string, unknown> }> = [];
    let oauthCalls = 0;
    const fetchMock: FetchLike = async (url, init) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        oauthCalls += 1;
        return ok({ access_token: 'tok-lyria', expires_in: 3600 });
      }
      calls.push({
        url,
        auth: init?.headers?.authorization,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return ok({ predictions: [{ bytesBase64Encoded: wavB64 }] });
    };
    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'proj-1', googleApplicationCredentials: adcPath }),
      fetchMock,
      {},
    );
    expect(lane.kind).toBe('lyria');

    const art = await lane.synthesize({ prompt: 'Epic orchestral swell, war drums, brass Braam' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://us-central1-aiplatform.googleapis.com/v1/projects/proj-1/locations/us-central1/publishers/google/models/${LYRIA_MODEL}:predict`,
    );
    expect(calls[0].auth).toBe('Bearer tok-lyria');
    const body = calls[0].body as {
      instances: Array<{ prompt: string; negative_prompt?: string }>;
      parameters: { sample_count: number };
    };
    expect(body.instances).toHaveLength(1);
    expect(body.instances[0].prompt).toContain('Epic orchestral swell');
    expect(body.instances[0].negative_prompt).toMatch(/vocals/i);
    expect(body.parameters.sample_count).toBe(1);

    expect(art.mimeType).toBe('audio/wav');
    expect(art.audioData.equals(wav)).toBe(true);
    expect(art.costUsd).toBe(LYRIA_CLIP_USD);
    expect(art.durationS).toBeCloseTo(1.0, 1);

    // Token is cached across calls within the same lane instance.
    await lane.synthesize({ prompt: 'Soft felt piano' });
    expect(oauthCalls).toBe(1);
  });

  it('prices each clip at the Lyria clip rate', () => {
    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      async () => ok({}),
      {},
    );
    expect(lane.price({ prompt: 'anything' })).toBe(LYRIA_CLIP_USD);
    expect(lane.price({ prompt: 'x' })).toBe(0.06);
  });

  it('refuses empty prompt before any fetch', async () => {
    let touched = false;
    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      async () => { touched = true; return ok({}); },
      {},
    );
    await expect(lane.synthesize({ prompt: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(touched).toBe(false);
  });

  it('maps provider failures: 403/401 → AUTH, 400 → VALIDATION, 429/500 → LANE_DOWN, non-RIFF → LANE_DOWN', async () => {
    const laneWith = (status: number, body: unknown) =>
      LyriaMusicLane.fromConfig(
        cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
        async (url) => (url.includes('oauth2.googleapis.com/token') ? ok({ access_token: 't', expires_in: 3600 }) : ok(body, status)),
        {},
      );
    await expect(laneWith(403, { error: { message: 'denied' } }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    await expect(laneWith(401, { error: { message: 'nope' } }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    await expect(laneWith(400, { error: { message: 'bad prompt' } }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(laneWith(429, { error: { message: 'quota' } }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
    await expect(laneWith(500, { error: { message: 'boom' } }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
    await expect(laneWith(200, { predictions: [] }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
    const notWav = Buffer.from('not a riff payload at all').toString('base64');
    await expect(laneWith(200, { predictions: [{ bytesBase64Encoded: notWav }] }).synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
  });

  it('unreadable ADC credentials file → AUTH (no network)', async () => {
    let touched = false;
    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: join(dir, 'missing.json') }),
      async () => { touched = true; return ok({}); },
      {},
    );
    await expect(lane.synthesize({ prompt: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    expect(touched).toBe(false);
  });

  it('honors LYRIA_MODEL / LYRIA_LOCATION overrides', async () => {
    const urls: string[] = [];
    const fetchMock: FetchLike = async (url) => {
      urls.push(url);
      if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 't', expires_in: 3600 });
      return ok({ predictions: [{ bytesBase64Encoded: wavB64 }] });
    };
    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      fetchMock,
      { LYRIA_MODEL: 'lyria-003', LYRIA_LOCATION: 'europe-west4' },
    );
    await lane.synthesize({ prompt: 'x' });
    expect(urls[1]).toBe(
      'https://europe-west4-aiplatform.googleapis.com/v1/projects/p1/locations/europe-west4/publishers/google/models/lyria-003:predict',
    );
  });

  it('wavDurationSeconds reads the RIFF header and falls back when unparseable', () => {
    expect(wavDurationSeconds(wav)).toBeCloseTo(1.0, 2);
    expect(wavDurationSeconds(Buffer.from('RIFFjunk'))).toBe(LYRIA_CLIP_SECONDS);
  });

  it('unwraps the double-RIFF container lyria-002 returns (outer data chunk IS a complete WAV)', async () => {
    // Live lyria-002 payload shape (verified on production 2026-12-24): a 44-byte
    // outer RIFF whose data chunk size is 2x the inner file, followed at offset 44
    // by a complete inner RIFF/WAVE. Naive header parsing reports 2x the duration.
    const inner = makeWav(48000 * 2); // 2.0s @ 48kHz stereo 16-bit
    const outer = Buffer.alloc(44);
    outer.write('RIFF', 0, 'ascii');
    outer.writeUInt32LE(36 + inner.length * 2, 4);
    outer.write('WAVE', 8, 'ascii');
    outer.write('fmt ', 12, 'ascii');
    outer.writeUInt32LE(16, 16);
    outer.writeUInt16LE(1, 20);
    outer.writeUInt16LE(2, 22);
    outer.writeUInt32LE(48000, 24);
    outer.writeUInt32LE(192000, 28);
    outer.writeUInt16LE(4, 32);
    outer.writeUInt16LE(16, 34);
    outer.write('data', 36, 'ascii');
    outer.writeUInt32LE(inner.length * 2, 40);
    const wrapped = Buffer.concat([outer, inner]);

    expect(wavDurationSeconds(wrapped)).toBeCloseTo(2.0, 2);

    const lane = LyriaMusicLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      async (url) =>
        url.includes('oauth2.googleapis.com/token')
          ? ok({ access_token: 't', expires_in: 3600 })
          : ok({ predictions: [{ bytesBase64Encoded: wrapped.toString('base64') }] }),
      {},
    );
    const art = await lane.synthesize({ prompt: 'Epic orchestral swell' });
    expect(art.audioData.equals(inner)).toBe(true);
    expect(art.durationS).toBeCloseTo(2.0, 2);
  });
});
