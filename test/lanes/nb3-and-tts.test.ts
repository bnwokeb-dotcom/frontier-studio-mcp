// test/lanes/nb3-and-tts.test.ts — NB3 image params + Gemini 3.8 TTS lane (fixtures, $0).
import { describe, it, expect } from 'vitest';
import { GeminiLane } from '../../src/lanes/gemini.js';
import { GeminiTTSLane } from '../../src/lanes/gemini_tts.js';
import { REAL_PNG_B64 } from '../fixtures/real_png.js';
import type { FetchLike } from '../../src/lanes/types.js';

function imageFetch(captured: { bodies: any[]; headers: any[] }): FetchLike {
  return async (url, init) => {
    captured.bodies.push(JSON.parse(String(init?.body ?? '{}')));
    captured.headers.push(init?.headers ?? {});
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ interaction: { id: 'int_nb3' }, output_image: { mime_type: 'image/png', data: REAL_PNG_B64 } }),
    };
  };
}

describe('GeminiLane Nano Banana 3 mode', () => {
  it('prices NB3 resolutions below Pro', () => {
    const lane = new GeminiLane('key', imageFetch({ bodies: [], headers: [] }), false, 'gemini-nano-banana-3');
    const req = { prompt: 'x', refImages: [], aspectRatio: '16:9', imageSize: '2K' as const };
    expect(lane.price(req)).toBeCloseTo(0.0504, 4);
    expect(new GeminiLane('key', imageFetch({ bodies: [], headers: [] })).price(req)).toBeCloseTo(0.134, 4); // Pro default unchanged
  });

  it('sends NB3 model + background/thinking params', async () => {
    const captured = { bodies: [] as any[], headers: [] as any[] };
    const lane = new GeminiLane('key', imageFetch(captured), false, 'gemini-nano-banana-3');
    const ref = await lane.submit({
      prompt: 'isolated brass compass', refImages: [], aspectRatio: '1:1', imageSize: '2K',
      background: 'transparent', thinkingLevel: 'high',
    });
    const body = captured.bodies[0];
    expect(body.model).toBe('gemini-nano-banana-3');
    expect(body.response_format).toMatchObject({ background: 'transparent', image_size: '2K' });
    expect(body.generation_config).toMatchObject({ thinking_level: 'high' });
    const art = await lane.result(ref);
    expect(art.data.length).toBeGreaterThan(100);
    expect(art.priceUsd).toBeCloseTo(0.0504, 4);
  });
});

describe('GeminiTTSLane', () => {
  const wavB64 = Buffer.from('RIFFfakeWavBytes').toString('base64');
  function ttsFetch(captured: { bodies: any[]; headers: any[]; urls: string[] }): FetchLike {
    return async (url, init) => {
      captured.urls.push(String(url));
      captured.headers.push(init?.headers ?? {});
      captured.bodies.push(JSON.parse(String(init?.body ?? '{}')));
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          id: 'int_tts',
          steps: [{ type: 'model_output', content: [{ type: 'audio', data: wavB64 }] }],
        }),
      };
    };
  }

  it('prices by audio tokens (25 tok/s at $9/1M)', () => {
    const lane = new GeminiTTSLane('key', ttsFetch({ bodies: [], headers: [], urls: [] }));
    // 150 chars ~ 10s => 250 tokens => $0.00225
    expect(lane.price({ dialogue: 'x'.repeat(150) })).toBeCloseTo(0.00225, 5);
  });

  it('synthesizes with style metadata and replicated voice id', async () => {
    const captured = { bodies: [] as any[], headers: [] as any[], urls: [] as string[] };
    const lane = new GeminiTTSLane('key', ttsFetch(captured));
    const art = await lane.synthesize({ dialogue: 'Show me the boy.', voiceId: 'voice_king1', style: 'clipped, procedural, calm' });
    expect(captured.urls[0]).toContain('generativelanguage.googleapis.com/v1beta/interactions');
    expect(captured.headers[0]).toMatchObject({ 'x-goog-api-key': 'key' });
    const body = captured.bodies[0];
    expect(body.model).toBe('gemini-3.8-flash-tts');
    expect(body.generation_config.speech_config).toEqual([{ voice: 'voice_king1' }]);
    const ann = body.input[0].content[0].annotations[0];
    expect(ann).toMatchObject({ type: 'speech_metadata', style: 'clipped, procedural, calm' });
    expect(art.audioData.toString()).toBe('RIFFfakeWavBytes');
    expect(art.mimeType).toBe('audio/wav');
  });

  it('refuses empty dialogue before any fetch', async () => {
    const lane = new GeminiTTSLane('key', ttsFetch({ bodies: [], headers: [], urls: [] }));
    await expect(lane.synthesize({ dialogue: '  ' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
