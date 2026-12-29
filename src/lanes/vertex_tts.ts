// src/lanes/vertex_tts.ts — Vertex AI Gemini TTS lane over ADC (authorized_user
// OAuth2). No API key: the Bearer token comes from the Application Default
// Credentials file (GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID), the same
// credential path the Omni video lane already uses.
//
// Endpoint: https://{location}-aiplatform.googleapis.com/v1/projects/{project}
//   /locations/{location}/publishers/google/models/{model}:generateContent
// Response: candidates[0].content.parts[0].inlineData.{mimeType,data}
//   - PCM payloads (audio/L16;codec=pcm;rate=NNNN) are wrapped in a 44-byte
//     RIFF/WAVE header (mono, 16-bit) at the rate the mime type declares.
//   - Already-WAV payloads pass through byte-identical.
// Pricing: $10/1M audio tokens at 25 tokens/sec => ~$0.0025 per 10s.
import type { StudioConfig } from '../config.js';
import { errAuth, errLaneDown, errValidation } from '../errors.js';
import { loadAuthorizedUserCreds, refreshAdcAccessToken, type AuthorizedUserCreds } from './adc.js';
import type { FetchLike } from './types.js';
import type { AudioArtifact, AudioLane, AudioLaneRequest } from './audio.js';

export const VERTEX_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const AUDIO_TOKEN_USD = 10 / 1_000_000;
const TOKENS_PER_SECOND = 25;
const CHARS_PER_SECOND_EST = 15;
const DEFAULT_PCM_RATE = 24000;

/** Wrap raw mono 16-bit PCM in a canonical 44-byte RIFF/WAVE header. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const channels = 1;
  const bitsPerSample = 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // format = PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function parsePcmRate(mimeType: string): number {
  const m = /rate=(\d+)/i.exec(mimeType);
  const rate = m ? Number(m[1]) : DEFAULT_PCM_RATE;
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_PCM_RATE;
}

interface InlineAudio {
  mimeType?: string;
  mime_type?: string;
  data?: string;
}

interface GenerateContentBody {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: InlineAudio;
        inline_data?: InlineAudio;
      }>;
    };
  }>;
}

export class VertexTtsLane implements AudioLane {
  readonly kind = 'vertex' as const;

  private creds: AuthorizedUserCreds | undefined;
  private accessToken = '';
  private tokenExpiresAt = 0;

  constructor(
    private readonly projectId: string,
    private readonly credentialsPath: string,
    private readonly location: string = 'us-central1',
    private readonly model: string = VERTEX_TTS_MODEL,
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  /** Synchronous constructor: refuses only when the ADC environment is absent.
   *  The credentials file itself is loaded lazily on the first synthesize so
   *  a missing/unreadable file surfaces as AUTH with zero network calls. */
  static fromConfig(
    cfg: Pick<StudioConfig, 'vertexLocation'> & Partial<StudioConfig>,
    fetchFn: FetchLike = fetch,
    env: Record<string, string | undefined> = process.env,
  ): VertexTtsLane {
    const projectId = (cfg.gcpProjectId ?? env.GCP_PROJECT_ID)?.trim();
    if (!projectId) {
      throw errAuth(
        'GCP_PROJECT_ID is not set',
        'set GCP_PROJECT_ID in .env (with GOOGLE_APPLICATION_CREDENTIALS) for the Vertex TTS lane',
      );
    }
    const adcPath = (cfg.googleApplicationCredentials ?? env.GOOGLE_APPLICATION_CREDENTIALS)?.trim();
    if (!adcPath) {
      throw errAuth(
        'GOOGLE_APPLICATION_CREDENTIALS is not set',
        'set GOOGLE_APPLICATION_CREDENTIALS or run gcloud auth application-default login',
      );
    }
    const location = env.VERTEX_TTS_LOCATION?.trim() || cfg.vertexLocation || 'us-central1';
    const model = env.VERTEX_TTS_MODEL?.trim() || VERTEX_TTS_MODEL;
    return new VertexTtsLane(projectId, adcPath, location, model, fetchFn);
  }

  private estimateSeconds(dialogue: string): number {
    return dialogue.length / CHARS_PER_SECOND_EST;
  }

  price(req: AudioLaneRequest): number {
    const tokens = this.estimateSeconds(req.dialogue) * TOKENS_PER_SECOND;
    return Math.max(0.0001, Number((tokens * AUDIO_TOKEN_USD).toFixed(5)));
  }

  private endpointUrl(): string {
    return `https://${this.location}-aiplatform.googleapis.com/v1/projects/${this.projectId}/locations/${this.location}/publishers/google/models/${this.model}:generateContent`;
  }

  private async ensureToken(): Promise<string> {
    if (!this.creds) {
      this.creds = await loadAuthorizedUserCreds(this.credentialsPath);
    }
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt) {
      const tok = await refreshAdcAccessToken(this.creds, this.fetchFn);
      this.accessToken = tok.access_token;
      this.tokenExpiresAt = Date.now() + (tok.expires_in - 60) * 1000;
    }
    return this.accessToken;
  }

  async synthesize(req: AudioLaneRequest): Promise<AudioArtifact> {
    if (!req.dialogue.trim()) {
      throw errValidation('dialogue text is required for audio synthesis', 'provide non-empty dialogue');
    }
    const token = await this.ensureToken();

    const voice = req.voiceId ?? req.voiceName ?? 'Kore';
    const style = req.style?.trim();
    const text = style ? `Say ${style}: ${req.dialogue}` : req.dialogue;
    const body = {
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
      },
    };

    let res: Awaited<ReturnType<FetchLike>>;
    let raw: string;
    try {
      res = await this.fetchFn(this.endpointUrl(), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      raw = await res.text();
    } catch (e) {
      throw errLaneDown(
        `Vertex TTS unreachable (${(e as Error).message})`,
        'retry; if it persists check status.cloud.google.com',
      );
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw errAuth(
          `Vertex TTS rejected credentials (${res.status}): ${raw.slice(0, 300)}`,
          'verify the Vertex AI API is enabled on the GCP project and refresh ADC consent',
        );
      }
      if (res.status === 429) {
        throw errLaneDown(
          `Vertex TTS quota/rate limited (429): ${raw.slice(0, 200)}`,
          'retry shortly; if it persists raise the project quota',
        );
      }
      if (res.status >= 400 && res.status < 500) {
        throw errValidation(
          `Vertex TTS rejected the request (${res.status}): ${raw.slice(0, 300)}`,
          'check voice name and dialogue text',
        );
      }
      throw errLaneDown(`Vertex TTS endpoint error (${res.status}): ${raw.slice(0, 200)}`, 'retry shortly');
    }

    let json: GenerateContentBody;
    try {
      json = JSON.parse(raw) as GenerateContentBody;
    } catch {
      throw errLaneDown('Vertex TTS returned malformed JSON', 'retry; if it persists the API contract may have changed');
    }

    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const inline = parts.find((p) => p.inlineData?.data)?.inlineData
      ?? parts.map((p) => p.inline_data).find((d) => d?.data);
    if (!inline?.data) {
      throw errLaneDown('Vertex TTS response has no audio part', 'retry the synthesis; if it persists simplify the line');
    }

    const mimeType = inline.mimeType ?? inline.mime_type ?? 'audio/wav';
    const decoded = Buffer.from(inline.data, 'base64');
    const isWav = /wav/i.test(mimeType) || (decoded.length >= 12 && decoded.subarray(0, 4).toString('ascii') === 'RIFF');
    const audioData = isWav ? decoded : pcmToWav(decoded, parsePcmRate(mimeType));

    const seconds = this.estimateSeconds(req.dialogue);
    return {
      audioData,
      mimeType: 'audio/wav',
      costUsd: this.price(req),
      durationEstimateS: Number(Math.max(0.1, seconds).toFixed(2)),
    };
  }
}
