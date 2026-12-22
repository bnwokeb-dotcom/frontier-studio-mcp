// test/qa/gemini_transport.test.ts — one Gemini transport: network errors fall back too.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { callGeminiJson } from '../../src/qa/gemini.js';

describe('callGeminiJson', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to Vertex when the API-key attempt fails at the network layer', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('generativelanguage.googleapis.com')) {
        throw new TypeError('fetch failed');
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
      }), { status: 200 });
    }));
    const res = await callGeminiJson({
      auth: {
        apiKey: 'k',
        vertex: { accessToken: 'tok', projectId: 'proj', location: 'global' },
      },
      model: 'gemini-3.8-flash',
      parts: [{ text: 'hi' }],
      label: 'VLM critic',
    });
    expect(res.text).toBe('{"ok":true}');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('aiplatform.googleapis.com');
  });

  it('throws the last network error when every attempt fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(callGeminiJson({
      auth: { apiKey: 'k' },
      model: 'gemini-3.8-flash',
      parts: [{ text: 'hi' }],
      label: 'VLM critic',
    })).rejects.toThrow(/fetch failed/);
  });
});
