// src/qa/asr.ts — Word-level captions without a cloud ASR dependency.
//
// Two engines, one contract (`TimedWord[]`):
// - align: forced alignment of the KNOWN TTS script onto detected speech
//   segments. Deterministic, offline, WER 0 by construction — the studio's
//   dialogue is TTS from a known script, so open transcription is unnecessary.
// - gemini: open transcription when no script is known, over the same critic
//   auth as the VLM (Gemini API key, Vertex ADC fallback).
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { TimedWord } from '../motion/spring_compositor.js';
import { probeMedia, type CriticVertexAuth } from './critic.js';
import { callGeminiJson, estimateGeminiCostUsd } from './gemini.js';

const execFile = promisify(execFileCb);

// ---------------------------------------------------------------------------
// Script normalisation
// ---------------------------------------------------------------------------

const TTS_CUE_TAG_RE = /\[(?:pause(?:\s*:\s*[^\]]*)?|breath|sigh|whisper|beat)\]/gi;

/** Spoken words of a script: TTS cue tags removed, punctuation stripped. */
export function tokenizeScript(text: string): string[] {
  const cleaned = text.replace(TTS_CUE_TAG_RE, ' ');
  const out: string[] = [];
  for (const raw of cleaned.split(/\s+/)) {
    const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (w.length > 0) out.push(w);
  }
  return out;
}

/** Comparison form used by WER: lowercase, no punctuation. */
function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').replace(/^'+|'+$/g, '');
}

// ---------------------------------------------------------------------------
// Speech detection (FFmpeg silencedetect)
// ---------------------------------------------------------------------------

export interface SpeechSegment {
  startS: number;
  endS: number;
}

/**
 * Speech intervals of an audio file via FFmpeg silencedetect (-35 dB, 0.25 s).
 * The complement of the silences, clamped to the file duration.
 */
export async function detectSpeechSegments(
  audioPath: string,
  opts: { noiseDb?: number; minSilenceS?: number } = {},
): Promise<SpeechSegment[]> {
  const probe = await probeMedia(audioPath);
  if (!probe.exists || probe.durationS <= 0) {
    throw new Error(`audio file not readable: ${audioPath}`);
  }
  const noiseDb = opts.noiseDb ?? -35;
  const minSilenceS = opts.minSilenceS ?? 0.25;
  let stderr = '';
  try {
    const res = await execFile('ffmpeg', [
      '-hide_banner', '-nostats',
      '-i', audioPath,
      '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilenceS}`,
      '-f', 'null', '-',
    ]);
    stderr = String(res.stderr ?? '');
  } catch (err: unknown) {
    stderr = String((err as { stderr?: string }).stderr ?? '');
    if (!stderr.includes('silence_')) throw err;
  }

  const silences: SpeechSegment[] = [];
  let pendingStart: number | undefined;
  for (const line of stderr.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*([0-9.]+)/);
    if (start) {
      pendingStart = Number(start[1]);
      continue;
    }
    const end = line.match(/silence_end:\s*([0-9.]+)/);
    if (end && pendingStart !== undefined) {
      silences.push({ startS: pendingStart, endS: Number(end[1]) });
      pendingStart = undefined;
    }
  }
  if (pendingStart !== undefined) silences.push({ startS: pendingStart, endS: probe.durationS });

  const segments: SpeechSegment[] = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.startS > cursor + 0.05) segments.push({ startS: cursor, endS: s.startS });
    cursor = Math.max(cursor, s.endS);
  }
  if (probe.durationS > cursor + 0.05) segments.push({ startS: cursor, endS: probe.durationS });
  return segments;
}

// ---------------------------------------------------------------------------
// Forced alignment
// ---------------------------------------------------------------------------

/** Rough syllable weight: vowel groups, minimum 1. */
function syllableWeight(word: string): number {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Places the script words inside the speech segments, proportional to each
 * word's syllable weight. Words never leave a segment and never overlap.
 */
export function alignScriptToAudio(
  words: string[],
  segments: SpeechSegment[],
  durationS: number,
): TimedWord[] {
  if (words.length === 0) return [];
  const usable = segments
    .filter((s) => s.endS - s.startS > 0.02)
    .sort((a, b) => b.endS - b.startS - (a.endS - a.startS));
  const chosen = (usable.length > 0 ? usable : [{ startS: 0, endS: Math.max(durationS, 0.05) }])
    .slice(0, Math.max(1, Math.min(usable.length, words.length)))
    .sort((a, b) => a.startS - b.startS);

  // Distribute words over segments proportionally to segment duration using
  // largest-remainder allocation (floor every exact quota, then hand the
  // leftover to the largest fractions), at least one word per segment.
  const totalDur = chosen.reduce((acc, s) => acc + (s.endS - s.startS), 0);
  const exact = chosen.map((s) => ((s.endS - s.startS) / totalDur) * words.length);
  const counts = exact.map((v) => Math.max(1, Math.floor(v)));
  let assigned = counts.reduce((a, b) => a + b, 0);
  const byFraction = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  let k = 0;
  while (assigned < words.length && byFraction.length > 0) {
    counts[byFraction[k % byFraction.length].i] += 1;
    assigned += 1;
    k += 1;
  }
  // If the minimum-one rule overshot (more segments than words), trim the
  // smallest-quota segments back to a floor of 1 in largest-remainder order.
  while (assigned > words.length) {
    const idx = counts
      .map((c, i) => ({ i, c }))
      .filter((x) => x.c > 1)
      .sort((a, b) => a.c - b.c)[0]?.i;
    if (idx === undefined) break;
    counts[idx] -= 1;
    assigned -= 1;
  }

  const timed: TimedWord[] = [];
  let cursorWord = 0;
  for (let s = 0; s < chosen.length; s += 1) {
    const seg = chosen[s];
    const segWords = words.slice(cursorWord, cursorWord + counts[s]);
    cursorWord += counts[s];
    if (segWords.length === 0) continue;
    const weights = segWords.map(syllableWeight);
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const span = seg.endS - seg.startS;
    let cursor = seg.startS;
    for (let k = 0; k < segWords.length; k += 1) {
      const share = (weights[k] / totalWeight) * span;
      const start = cursor;
      const end = k === segWords.length - 1 ? seg.endS : cursor + share;
      timed.push({ word: segWords[k], start_s: Number(start.toFixed(3)), end_s: Number(end.toFixed(3)) });
      cursor = end;
    }
  }
  return timed;
}

// ---------------------------------------------------------------------------
// SRT
// ---------------------------------------------------------------------------

function srtTimestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(millis, 3)}`;
}

/** Word-timed captions to SRT cues, chunked by words and line length. */
export function buildSrt(
  words: TimedWord[],
  opts: { wordsPerCue?: number; maxChars?: number } = {},
): string {
  if (words.length === 0) return '';
  const maxWords = Math.max(1, opts.wordsPerCue ?? 4);
  const maxChars = Math.max(8, opts.maxChars ?? 42);
  const cues: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  for (const w of words) {
    const nextLen = [...cur, w].map((c) => c.word).join(' ').length;
    if (cur.length > 0 && (cur.length >= maxWords || nextLen > maxChars)) {
      cues.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) cues.push(cur);

  return cues
    .map((cue, i) =>
      [
        String(i + 1),
        `${srtTimestamp(cue[0].start_s)} --> ${srtTimestamp(cue[cue.length - 1].end_s)}`,
        cue.map((c) => c.word).join(' '),
        '',
      ].join('\n'),
    )
    .join('\n');
}

// ---------------------------------------------------------------------------
// WER
// ---------------------------------------------------------------------------

export interface WerResult {
  wer: number;
  substitutions: number;
  insertions: number;
  deletions: number;
  refWords: number;
  hypWords: number;
}

/** Word error rate between a reference text and a hypothesis (words or text). */
export function computeWer(reference: string, hypothesis: string | TimedWord[]): WerResult {
  const ref = tokenizeScript(reference).map(normalizeToken).filter(Boolean);
  const hypTokens = typeof hypothesis === 'string' ? tokenizeScript(hypothesis) : hypothesis.map((w) => w.word);
  const hyp = hypTokens.map(normalizeToken).filter(Boolean);

  // Levenshtein with operation counts.
  const rows = ref.length + 1;
  const cols = hyp.length + 1;
  const dist = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1) dist[i][0] = i;
  for (let j = 0; j < cols; j += 1) dist[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dist[i][j] = Math.min(dist[i - 1][j] + 1, dist[i][j - 1] + 1, dist[i - 1][j - 1] + cost);
    }
  }

  // Backtrace to attribute operations.
  let i = ref.length;
  let j = hyp.length;
  let substitutions = 0;
  let insertions = 0;
  let deletions = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1] && dist[i][j] === dist[i - 1][j - 1]) {
      i -= 1; j -= 1;
    } else if (i > 0 && j > 0 && dist[i][j] === dist[i - 1][j - 1] + 1) {
      substitutions += 1; i -= 1; j -= 1;
    } else if (j > 0 && dist[i][j] === dist[i][j - 1] + 1) {
      insertions += 1; j -= 1;
    } else {
      deletions += 1; i -= 1;
    }
  }

  const refWords = ref.length;
  const wer = refWords === 0 ? (hyp.length === 0 ? 0 : 1) : (substitutions + insertions + deletions) / refWords;
  return { wer: Number(wer.toFixed(4)), substitutions, insertions, deletions, refWords, hypWords: hyp.length };
}

/** Reading order text of word-timed captions. */
export function wordsToText(words: TimedWord[]): string {
  return words.map((w) => w.word).join(' ');
}

// ---------------------------------------------------------------------------
// Gemini open transcription (no script available)
// ---------------------------------------------------------------------------

export interface GeminiAsrAuth {
  criticApiKey?: string;
  criticVertex?: CriticVertexAuth;
}

export interface GeminiAsrResult {
  words: TimedWord[];
  model: string;
  text: string;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  estimatedUsd: number;
}

export const DEFAULT_ASR_MODEL = 'gemini-3.8-flash';

const ASR_SCHEMA = {
  type: 'OBJECT',
  properties: {
    words: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          word: { type: 'STRING' },
          start_s: { type: 'NUMBER' },
          end_s: { type: 'NUMBER' },
        },
        required: ['word', 'start_s', 'end_s'],
      },
    },
  },
  required: ['words'],
} as const;

function mimeFor(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'mp3') return 'audio/mp3';
  if (ext === 'm4a') return 'audio/mp4';
  if (ext === 'ogg') return 'audio/ogg';
  if (ext === 'flac') return 'audio/flac';
  return 'audio/wav';
}

/**
 * Transcribes an audio file to word timings with Gemini. Same auth ladder as
 * the VLM critic: API key first, then Vertex AI (ADC) on auth/quota statuses.
 */
export async function transcribeAudioWithGemini(
  audioPath: string,
  auth: GeminiAsrAuth,
  opts: { model?: string; durationS?: number } = {},
): Promise<GeminiAsrResult> {
  const model = opts.model?.trim() || process.env.QC_ASR_MODEL?.trim() || DEFAULT_ASR_MODEL;
  const bytes = await readFile(audioPath);
  const durationLine =
    opts.durationS && opts.durationS > 0 ? `The audio is ${opts.durationS.toFixed(2)} seconds long. ` : '';

  const { text: raw, usage } = await callGeminiJson({
    auth: {
      ...(auth.criticApiKey ? { apiKey: auth.criticApiKey } : {}),
      ...(auth.criticVertex ? { vertex: auth.criticVertex } : {}),
    },
    model,
    parts: [
      {
        text: `${durationLine}Transcribe this audio word by word. Return every spoken word exactly as heard, with start_s and end_s in seconds from the start of the audio. Words must be in order, non-overlapping, and inside the audio duration. Do not add words that are not spoken.`,
      },
      { inlineData: { mimeType: mimeFor(audioPath), data: bytes.toString('base64') } },
    ],
    schema: ASR_SCHEMA,
    label: 'ASR',
  });

  let parsed: { words?: Array<{ word?: unknown; start_s?: unknown; end_s?: unknown }> };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new Error(`ASR response for ${basename(audioPath)} was not valid JSON`);
  }
  const parsedWords = (parsed.words ?? [])
    .filter((w) => typeof w.word === 'string' && Number.isFinite(w.start_s) && Number.isFinite(w.end_s))
    .map((w) => ({ word: String(w.word).trim(), start_s: Number(w.start_s), end_s: Number(w.end_s) }))
    .filter((w) => w.word.length > 0 && w.end_s > w.start_s)
    .sort((a, b) => a.start_s - b.start_s);
  // Repair model drift deterministically: clamp into the stem duration and
  // drop overlaps instead of letting them reach the caption renderers.
  const words: TimedWord[] = [];
  for (const w of parsedWords) {
    const maxEnd = opts.durationS && opts.durationS > 0 ? opts.durationS : Number.POSITIVE_INFINITY;
    const prevEnd = words.length > 0 ? words[words.length - 1].end_s : 0;
    const start = Math.max(0, w.start_s, prevEnd);
    const end = Math.min(w.end_s, maxEnd);
    if (end <= start) continue;
    words.push({ word: w.word, start_s: start, end_s: end });
  }
  if (words.length === 0) throw new Error(`ASR returned no words for ${basename(audioPath)}`);

  return {
    words,
    model,
    text: wordsToText(words),
    promptTokens: usage.promptTokens,
    candidateTokens: usage.candidateTokens,
    totalTokens: usage.totalTokens,
    estimatedUsd: estimateGeminiCostUsd(usage.promptTokens, usage.candidateTokens),
  };
}
