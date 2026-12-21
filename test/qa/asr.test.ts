// test/qa/asr.test.ts — Captions/transcribe core: script normalisation, forced
// alignment against known TTS script, SRT building, and WER verification.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  tokenizeScript,
  alignScriptToAudio,
  buildSrt,
  computeWer,
  wordsToText,
  transcribeAudioWithGemini,
  type SpeechSegment,
} from '../../src/qa/asr.js';

describe('tokenizeScript', () => {
  it('strips TTS cue tags and punctuation, keeping spoken words', () => {
    const words = tokenizeScript('We ride [pause: 800ms] at dawn, [breath] my king — the snow remembers.');
    expect(words).toEqual(['We', 'ride', 'at', 'dawn', 'my', 'king', 'the', 'snow', 'remembers']);
  });

  it('keeps apostrophes and internal hyphens inside a word', () => {
    expect(tokenizeScript("Don't look back — the wyrm's frost-bitten hall.")).toEqual([
      "Don't", 'look', 'back', "the", "wyrm's", 'frost-bitten', 'hall',
    ]);
  });

  it('returns an empty list for cue-only text', () => {
    expect(tokenizeScript('[breath] [pause: 400ms]')).toEqual([]);
  });
});

describe('alignScriptToAudio', () => {
  const words = ['one', 'two', 'three', 'four', 'five', 'six'];

  it('distributes words across speech segments, anchored to each segment', () => {
    const segments: SpeechSegment[] = [
      { startS: 0.2, endS: 1.0 },
      { startS: 1.6, endS: 2.8 },
    ];
    const timed = alignScriptToAudio(words, segments, 3.0);

    expect(timed).toHaveLength(words.length);
    expect(timed[0].word).toBe('one');
    expect(timed[timed.length - 1].word).toBe('six');
    expect(timed[0].start_s).toBeCloseTo(0.2, 6);
    expect(timed[timed.length - 1].end_s).toBeCloseTo(2.8, 6);
  });

  it('produces monotonic non-overlapping timings entirely inside speech', () => {
    const segments: SpeechSegment[] = [
      { startS: 0.1, endS: 0.7 },
      { startS: 1.1, endS: 2.0 },
    ];
    const timed = alignScriptToAudio(words, segments, 2.2);
    for (let i = 0; i < timed.length; i += 1) {
      expect(timed[i].end_s).toBeGreaterThan(timed[i].start_s);
      if (i > 0) expect(timed[i].start_s).toBeGreaterThanOrEqual(timed[i - 1].end_s - 1e-9);
      const inSegment = segments.some((s) => timed[i].start_s >= s.startS - 1e-9 && timed[i].end_s <= s.endS + 1e-9);
      expect(inSegment, `${timed[i].word} outside speech`).toBe(true);
    }
  });

  it('spreads across the whole stem when no speech segments are detected', () => {
    const timed = alignScriptToAudio(['alpha', 'beta'], [], 4.0);
    expect(timed[0].start_s).toBeCloseTo(0, 6);
    expect(timed[1].end_s).toBeCloseTo(4.0, 6);
    expect(timed[1].start_s).toBeCloseTo(timed[0].end_s, 6);
  });

  it('weights words by syllable count inside a segment', () => {
    const timed = alignScriptToAudio(['a', 'extraordinary'], [{ startS: 0, endS: 3 }], 3);
    const short = timed[0].end_s - timed[0].start_s;
    const long = timed[1].end_s - timed[1].start_s;
    expect(long).toBeGreaterThan(short * 3);
  });

  it('uses the longest segments when there are more segments than words', () => {
    const timed = alignScriptToAudio(['solo'], [
      { startS: 0, endS: 0.2 },
      { startS: 1.0, endS: 2.0 },
    ], 2.2);
    expect(timed).toHaveLength(1);
    expect(timed[0].start_s).toBeGreaterThanOrEqual(1.0);
    expect(timed[0].end_s).toBeLessThanOrEqual(2.0);
  });

  it('allocates proportionally to segment duration (largest remainder)', () => {
    // 10 words over 1 s + 9 s: proportional is 1 / 9, not an even split.
    const ten = Array.from({ length: 10 }, (_, i) => `w${i}`);
    const timed = alignScriptToAudio(ten, [{ startS: 0, endS: 1 }, { startS: 1, endS: 10 }], 10);
    const inFirst = timed.filter((w) => w.end_s <= 1 + 1e-9).length;
    expect(inFirst).toBe(1);
    expect(timed.length - inFirst).toBe(9);
  });

  it('returns an empty list for an empty script', () => {
    expect(alignScriptToAudio([], [{ startS: 0, endS: 1 }], 1)).toEqual([]);
  });
});

describe('buildSrt', () => {
  it('emits numbered cues with comma-millisecond timestamps', () => {
    const srt = buildSrt([
      { word: 'We', start_s: 0, end_s: 0.4 },
      { word: 'ride', start_s: 0.4, end_s: 0.9 },
      { word: 'at', start_s: 1.2, end_s: 1.35 },
      { word: 'dawn', start_s: 1.35, end_s: 1.9 },
    ], { wordsPerCue: 2 });

    expect(srt).toBe(
      [
        '1', '00:00:00,000 --> 00:00:00,900', 'We ride', '',
        '2', '00:00:01,200 --> 00:00:01,900', 'at dawn', '',
      ].join('\n'),
    );
  });

  it('splits a cue when the joined line would exceed the max characters', () => {
    const srt = buildSrt([
      { word: 'extraordinarily', start_s: 0, end_s: 0.5 },
      { word: 'long', start_s: 0.5, end_s: 0.8 },
    ], { wordsPerCue: 4, maxChars: 10 });
    expect(srt.split('\n').filter((l) => l.includes('-->'))).toHaveLength(2);
  });

  it('returns an empty string for no words', () => {
    expect(buildSrt([])).toBe('');
  });
});

describe('computeWer', () => {
  it('is 0 for an exact match ignoring case and punctuation', () => {
    const r = computeWer('We ride at dawn, my king.', 'we ride at dawn my king');
    expect(r.wer).toBe(0);
    expect(r.refWords).toBe(6);
  });

  it('counts substitutions, deletions and insertions', () => {
    // ref: the snow remembers us
    // hyp: the snow forgets us all
    const r = computeWer('the snow remembers us', 'the snow forgets us all');
    expect(r.substitutions).toBe(1);
    expect(r.insertions).toBe(1);
    expect(r.deletions).toBe(0);
    expect(r.wer).toBeCloseTo(2 / 4, 6);
  });

  it('penalises a dropped word as a deletion', () => {
    const r = computeWer('hold the line', 'hold line');
    expect(r.deletions).toBe(1);
    expect(r.wer).toBe(0.3333); // 1/3, rounded to 4 decimals by contract
  });

  it('is 1 when everything is missing', () => {
    expect(computeWer('hold the line', '').wer).toBe(1);
  });
});

describe('wordsToText', () => {
  it('joins words in order', () => {
    expect(wordsToText([
      { word: 'We', start_s: 0, end_s: 0.2 },
      { word: 'ride', start_s: 0.2, end_s: 0.5 },
    ])).toBe('We ride');
  });
});

// ---------------------------------------------------------------------------
// Gemini ASR transport (mocked fetch): auth ladder, parsing, fail-closed
// ---------------------------------------------------------------------------

describe('transcribeAudioWithGemini', () => {
  const roots: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  async function fakeWav(): Promise<string> {
    const root = mkdtempSync(join(tmpdir(), 'asr-'));
    roots.push(root);
    const p = join(root, 'line.wav');
    await writeFile(p, Buffer.from('RIFF-fake-wav-bytes'));
    return p;
  }

  const envelope = (words: Array<{ word: string; start_s: number; end_s: number }>) =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ words }) }] } }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 50, totalTokenCount: 1050 },
      }),
      { status: 200 },
    );

  it('sends the API key as a header and returns parsed words with a cost', async () => {
    const wav = await fakeWav();
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
      return envelope([{ word: 'Hello', start_s: 0, end_s: 0.4 }, { word: 'there', start_s: 0.4, end_s: 0.9 }]);
    });

    const res = await transcribeAudioWithGemini(wav, { criticApiKey: 'test-key' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('generativelanguage.googleapis.com');
    expect(calls[0].headers['x-goog-api-key']).toBe('test-key');
    expect(res.text).toBe('Hello there');
    expect(res.totalTokens).toBe(1050);
    expect(res.estimatedUsd).toBeGreaterThan(0);
  });

  it('falls back to Vertex ADC on a quota-exhausted API key', async () => {
    const wav = await fakeWav();
    const calls: Array<{ url: string; auth?: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(url), auth: headers.authorization });
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return new Response('{}', { status: 402 });
      }
      return envelope([{ word: 'ok', start_s: 0, end_s: 0.2 }]);
    });

    const res = await transcribeAudioWithGemini(wav, {
      criticApiKey: 'spent',
      criticVertex: { accessToken: 'adc-token', projectId: 'proj' },
    });
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain('/projects/proj/locations/global/publishers/google/models/');
    expect(calls[1].auth).toBe('Bearer adc-token');
    expect(res.words).toHaveLength(1);
  });

  it('fails closed on malformed JSON and on an empty word list', async () => {
    const wav = await fakeWav();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }),
        { status: 200 },
      ),
    );
    await expect(transcribeAudioWithGemini(wav, { criticApiKey: 'k' })).rejects.toThrow(/not valid JSON/);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => envelope([]));
    await expect(transcribeAudioWithGemini(wav, { criticApiKey: 'k' })).rejects.toThrow(/no words/);
  });

  it('repairs shuffled and overflowing ASR words: sorted, clamped, non-overlapping', async () => {
    const wav = await fakeWav();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      envelope([
        { word: 'late', start_s: 1.5, end_s: 3.0 },
        { word: 'early', start_s: 0.2, end_s: 0.9 },
        { word: 'overlap', start_s: 0.5, end_s: 1.2 },
      ]),
    );
    const res = await transcribeAudioWithGemini(wav, { criticApiKey: 'k' }, { durationS: 2 });
    expect(res.words.map((w) => w.word)).toEqual(['early', 'overlap', 'late']);
    for (let i = 1; i < res.words.length; i += 1) {
      expect(res.words[i].start_s).toBeGreaterThanOrEqual(res.words[i - 1].end_s);
    }
    expect(res.words[res.words.length - 1].end_s).toBeLessThanOrEqual(2);
  });

  it('refuses to run without credentials', async () => {
    const wav = await fakeWav();
    await expect(transcribeAudioWithGemini(wav, {})).rejects.toThrow(/no ASR credentials/);
  });
});
