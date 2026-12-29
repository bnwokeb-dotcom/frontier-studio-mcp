// test/lanes/vertex_tts.test.ts — Vertex ADC TTS lane (Gemini TTS via
// generateContent + authorized_user OAuth2, raw PCM wrapped in WAV).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VertexTtsLane, pcmToWav, VERTEX_TTS_MODEL } from '../../src/lanes/vertex_tts.js';
import type { FetchLike } from '../../src/lanes/types.js';

const ok = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
});

describe('VertexTtsLane (ADC Gemini TTS via Vertex generateContent)', () => {
  let dir: string;
  let adcPath: string;
  const pcm = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
  const b64 = pcm.toString('base64');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fsm-vtxtts-'));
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
    expect(() => VertexTtsLane.fromConfig(cfg(), undefined, {})).toThrow(/GCP_PROJECT_ID is not set/);
    expect(() =>
      VertexTtsLane.fromConfig(cfg(), undefined, { GCP_PROJECT_ID: 'p1' }),
    ).toThrow(/GOOGLE_APPLICATION_CREDENTIALS is not set/);
  });

  it('calls Vertex generateContent with ADC Bearer token, voice config, and wraps raw PCM in a 24kHz mono 16-bit WAV', async () => {
    const calls: Array<{ url: string; auth?: string; body?: Record<string, unknown> }> = [];
    let oauthCalls = 0;
    const fetchMock: FetchLike = async (url, init) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        oauthCalls += 1;
        return ok({ access_token: 'tok-adc-123', expires_in: 3600 });
      }
      calls.push({
        url,
        auth: init?.headers?.authorization,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return ok({
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b64 } }] } },
        ],
      });
    };
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'proj-1', googleApplicationCredentials: adcPath }),
      fetchMock,
      {},
    );
    expect(lane.kind).toBe('vertex');

    const art = await lane.synthesize({ dialogue: 'We ride at dawn.', voiceName: 'Kore' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://us-central1-aiplatform.googleapis.com/v1/projects/proj-1/locations/us-central1/publishers/google/models/${VERTEX_TTS_MODEL}:generateContent`,
    );
    expect(calls[0].url).toContain('gemini-2.5-flash-preview-tts');
    expect(calls[0].auth).toBe('Bearer tok-adc-123');
    const body = calls[0].body as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      generationConfig: {
        responseModalities: string[];
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } };
      };
    };
    expect(body.contents[0].role).toBe('user');
    expect(body.contents[0].parts[0].text).toBe('We ride at dawn.');
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');

    expect(art.mimeType).toBe('audio/wav');
    expect(art.audioData.length).toBe(44 + pcm.length);
    const wav = art.audioData;
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
    expect(art.durationEstimateS).toBeGreaterThan(0);
    expect(art.costUsd).toBeGreaterThan(0);

    // Token is cached across calls within the same lane instance.
    await lane.synthesize({ dialogue: 'Again.' });
    expect(oauthCalls).toBe(1);
  });

  it('prices by audio tokens (25 tok/s at $10/1M, min $0.0001)', () => {
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      async () => ok({}),
      {},
    );
    // 150 chars ~ 10s => 250 tokens => $0.0025
    expect(lane.price({ dialogue: 'x'.repeat(150) })).toBeCloseTo(0.0025, 5);
    expect(lane.price({ dialogue: 'hi' })).toBe(0.0001);
  });

  it('rides delivery style as the documented natural-language prefix', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock: FetchLike = async (url, init) => {
      if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 't', expires_in: 3600 });
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return ok({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b64 } }] } }] });
    };
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      fetchMock,
      {},
    );
    await lane.synthesize({ dialogue: 'We ride at dawn.', style: 'grief-stricken, quiet' });
    const text = (bodies[0].contents as Array<{ parts: Array<{ text: string }> }>)[0].parts[0].text;
    expect(text).toBe('Say grief-stricken, quiet: We ride at dawn.');
  });

  it('honors the PCM rate in the mime type and passes through an already-WAV payload', async () => {
    const wavBytes = pcmToWav(pcm, 16000);
    const fetchMock: FetchLike = async (url) => {
      if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 't', expires_in: 3600 });
      return ok({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=16000', data: pcm.toString('base64') } }] } }],
      });
    };
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      fetchMock,
      {},
    );
    const art = await lane.synthesize({ dialogue: 'Hello.' });
    expect(art.audioData.readUInt32LE(24)).toBe(16000);

    const wavFetch: FetchLike = async (url) => {
      if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 't', expires_in: 3600 });
      return ok({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wavBytes.toString('base64') } }] } }],
      });
    };
    const lane2 = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      wavFetch,
      {},
    );
    const art2 = await lane2.synthesize({ dialogue: 'Hello.' });
    expect(art2.audioData.equals(wavBytes)).toBe(true);
  });

  it('refuses empty dialogue before any fetch', async () => {
    let touched = false;
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      async () => { touched = true; return ok({}); },
      {},
    );
    await expect(lane.synthesize({ dialogue: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(touched).toBe(false);
  });

  it('maps provider failures: 403 → AUTH, 400 → VALIDATION, 429/500 → LANE_DOWN, no audio → LANE_DOWN', async () => {
    const laneWith = (status: number, body: unknown) =>
      VertexTtsLane.fromConfig(
        cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
        async (url) => (url.includes('oauth2.googleapis.com/token') ? ok({ access_token: 't', expires_in: 3600 }) : ok(body, status)),
        {},
      );
    await expect(laneWith(403, { error: { message: 'denied' } }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    await expect(laneWith(401, { error: { message: 'nope' } }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    await expect(laneWith(400, { error: { message: 'bad voice' } }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(laneWith(429, { error: { message: 'quota' } }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
    await expect(laneWith(500, { error: { message: 'boom' } }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
    await expect(laneWith(200, { candidates: [{ content: { parts: [] } }] }).synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'LANE_DOWN' });
  });

  it('unreadable ADC credentials file → AUTH (no network)', async () => {
    let touched = false;
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: join(dir, 'missing.json') }),
      async () => { touched = true; return ok({}); },
      {},
    );
    await expect(lane.synthesize({ dialogue: 'x' })).rejects.toMatchObject({ code: 'AUTH' });
    expect(touched).toBe(false);
  });

  it('honors VERTEX_TTS_MODEL / VERTEX_TTS_LOCATION overrides', async () => {
    const urls: string[] = [];
    const fetchMock: FetchLike = async (url) => {
      urls.push(url);
      if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 't', expires_in: 3600 });
      return ok({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b64 } }] } }] });
    };
    const lane = VertexTtsLane.fromConfig(
      cfg({ gcpProjectId: 'p1', googleApplicationCredentials: adcPath }),
      fetchMock,
      { VERTEX_TTS_MODEL: 'gemini-2.5-pro-preview-tts', VERTEX_TTS_LOCATION: 'europe-west4' },
    );
    await lane.synthesize({ dialogue: 'x' });
    expect(urls[1]).toBe(
      'https://europe-west4-aiplatform.googleapis.com/v1/projects/p1/locations/europe-west4/publishers/google/models/gemini-2.5-pro-preview-tts:generateContent',
    );
  });
});
