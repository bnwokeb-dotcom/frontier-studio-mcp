// src/lanes/gemini_tts.ts — Gemini 3.8 Flash TTS lane (Interactions API).
// Best practice (official speech guide): text is verbatim transcript only;
// sustained delivery in speech_metadata.style; voice identity carried by a
// designed/replicated voice_... ID with minimal style strings. Pricing:
// $9/1M audio tokens, 25 tokens/sec => ~$0.00225 per 10s (2026 intro).
import type { StudioConfig } from '../config.js';
import { errAuth, errLaneDown, errValidation } from '../errors.js';
import type { FetchLike } from './types.js';
import type { AudioArtifact, AudioLane, AudioLaneRequest } from './audio.js';

export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
const AUDIO_TOKEN_USD = 9 / 1_000_000;
const TOKENS_PER_SECOND = 25;
const CHARS_PER_SECOND_EST = 15;

interface TtsResponseBody {
  output_audio?: { data?: string; mime_type?: string };
  steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
}

export class GeminiTTSLane implements AudioLane {
  readonly kind = 'gemini' as const;
  static readonly ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  static readonly API_REVISION = '2026-05-20';

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: FetchLike = fetch,
    private readonly model: string = GEMINI_TTS_MODEL,
  ) {
    if (!apiKey) {
      throw errAuth('missing GEMINI_API_KEY for Gemini TTS lane', 'set GEMINI_API_KEY in .env');
    }
  }

  static fromConfig(cfg: StudioConfig, fetchFn: FetchLike = fetch): GeminiTTSLane {
    if (!cfg.geminiApiKey) {
      throw errAuth('GEMINI_API_KEY is not set', 'set GEMINI_API_KEY in .env for the Gemini TTS lane');
    }
    return new GeminiTTSLane(cfg.geminiApiKey, fetchFn);
  }

  private estimateSeconds(dialogue: string): number {
    return dialogue.length / CHARS_PER_SECOND_EST;
  }

  price(req: AudioLaneRequest): number {
    const tokens = this.estimateSeconds(req.dialogue) * TOKENS_PER_SECOND;
    return Math.max(0.0001, Number((tokens * AUDIO_TOKEN_USD).toFixed(5)));
  }

  async synthesize(req: AudioLaneRequest): Promise<AudioArtifact> {
    if (!req.dialogue.trim()) {
      throw errValidation('dialogue text is required for audio synthesis', 'provide non-empty dialogue');
    }
    const voice = req.voiceId ?? req.voiceName ?? 'Kore';
    const textPart: Record<string, unknown> = { type: 'text', text: req.dialogue };
    if (req.style?.trim()) {
      textPart.annotations = [{ type: 'speech_metadata', style: req.style }];
    }
    const body = {
      model: this.model,
      input: [{ type: 'user_input', content: [textPart] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    };
    let res: Awaited<ReturnType<FetchLike>>;
    let raw: string;
    try {
      res = await this.fetchFn(GeminiTTSLane.ENDPOINT, {
        method: 'POST',
        headers: {
          'x-goog-api-key': this.apiKey,
          'content-type': 'application/json',
          'Api-Revision': GeminiTTSLane.API_REVISION,
        },
        body: JSON.stringify(body),
      });
      raw = await res.text();
    } catch (e) {
      throw errLaneDown(`Gemini TTS unreachable (${(e as Error).message})`, 'retry; if it persists check status.google.com');
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw errAuth(`Gemini TTS rejected the API key (${res.status})`, 'check GEMINI_API_KEY in .env, then retry');
      }
      if (res.status >= 400 && res.status < 500) {
        throw errValidation(`Gemini TTS rejected the request: ${raw.slice(0, 300)}`, 'check voice id and dialogue text');
      }
      throw errLaneDown(`Gemini TTS endpoint error (${res.status}): ${raw.slice(0, 200)}`, 'retry shortly');
    }
    let json: TtsResponseBody;
    try { json = JSON.parse(raw) as TtsResponseBody; } catch {
      throw errLaneDown('Gemini TTS returned malformed JSON', 'retry; if it persists the API contract may have changed');
    }
    const audioBlock = json.output_audio?.data
      ? json.output_audio
      : (json.steps ?? []).flatMap((s) => s.content ?? []).find((c) => c.type === 'audio');
    if (!audioBlock?.data) {
      throw errLaneDown('Gemini TTS response has no audio block', 'retry the synthesis; if it persists simplify the line');
    }
    const seconds = this.estimateSeconds(req.dialogue);
    return {
      audioData: Buffer.from(audioBlock.data, 'base64'),
      mimeType: audioBlock.mime_type ?? 'audio/wav',
      costUsd: Math.round(seconds * TOKENS_PER_SECOND * AUDIO_TOKEN_USD * 100000) / 100000,
      durationEstimateS: Number(seconds.toFixed(2)),
    };
  }
}
