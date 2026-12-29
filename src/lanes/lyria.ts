// src/lanes/lyria.ts — ADC music lane: Google Lyria on Vertex AI via the
// authorized_user OAuth2 ADC credential (GOOGLE_APPLICATION_CREDENTIALS +
// GCP_PROJECT_ID). No API key.
//
// Endpoint: https://{location}-aiplatform.googleapis.com/v1/projects/{project}
//   /locations/{location}/publishers/google/models/{model}:predict
// Body: { instances: [{ prompt, negative_prompt }], parameters: { sample_count: 1 } }
// Response: predictions[0].bytesBase64Encoded = base64 RIFF/WAVE (48kHz stereo 16-bit, ~30s).
// Pricing: ~$0.06 per 30s clip (per generation).
import type { StudioConfig } from '../config.js';
import { errAuth, errLaneDown, errValidation } from '../errors.js';
import { loadAuthorizedUserCreds, refreshAdcAccessToken, type AuthorizedUserCreds } from './adc.js';
import type { FetchLike } from './types.js';

export const LYRIA_MODEL = 'lyria-002';
export const LYRIA_CLIP_USD = 0.06;
export const LYRIA_CLIP_SECONDS = 32.77;
export const LYRIA_NEGATIVE_PROMPT = 'vocals, lyrics, speech, harsh distortion, clipping, noise';

export interface MusicLaneRequest {
  prompt: string;
  negativePrompt?: string;
}

export interface MusicArtifact {
  audioData: Buffer;
  mimeType: string;
  costUsd: number;
  durationS: number;
}

export interface MusicLane {
  readonly kind: 'lyria';
  price(request: MusicLaneRequest): number;
  synthesize(request: MusicLaneRequest): Promise<MusicArtifact>;
}

/** Lyria-002 returns a container RIFF whose single data chunk is itself a
 *  complete RIFF/WAVE file (outer header claims double the real size). Unwrap
 *  the inner RIFF so the written WAV, ffprobe and duration all agree. */
export function unwrapLyriaWav(buf: Buffer): Buffer {
  if (
    buf.length < 88
    || buf.subarray(0, 4).toString('ascii') !== 'RIFF'
    || buf.subarray(8, 12).toString('ascii') !== 'WAVE'
    || buf.subarray(12, 16).toString('ascii') !== 'fmt '
    || buf.subarray(36, 40).toString('ascii') !== 'data'
    || buf.subarray(44, 48).toString('ascii') !== 'RIFF'
    || buf.subarray(52, 56).toString('ascii') !== 'WAVE'
  ) {
    return buf;
  }
  const innerSize = buf.readUInt32LE(48);
  const innerEnd = 44 + 8 + innerSize;
  if (!Number.isFinite(innerSize) || innerSize < 36 || innerEnd > buf.length) return buf;
  return buf.subarray(44, innerEnd);
}

/** Parse duration seconds from a RIFF/WAVE header without ffprobe. Falls back to LYRIA_CLIP_SECONDS. */
export function wavDurationSeconds(wav: Buffer): number {
  wav = unwrapLyriaWav(wav);
  if (wav.length < 44 || wav.subarray(0, 4).toString('ascii') !== 'RIFF' || wav.subarray(8, 12).toString('ascii') !== 'WAVE') {
    return LYRIA_CLIP_SECONDS;
  }
  let byteRate = 0;
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.subarray(offset, offset + 4).toString('ascii');
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 16 <= wav.length && size >= 16) {
      byteRate = wav.readUInt32LE(offset + 16);
    } else if (id === 'data') {
      if (byteRate > 0 && size > 0) {
        const seconds = size / byteRate;
        if (Number.isFinite(seconds) && seconds > 0) return Number(seconds.toFixed(2));
      }
      break;
    }
    offset += 8 + size + (size % 2);
  }
  return LYRIA_CLIP_SECONDS;
}

interface PredictBody {
  predictions?: Array<{
    bytesBase64Encoded?: string;
    audioContent?: string;
    audio?: string;
  }>;
}

export class LyriaMusicLane implements MusicLane {
  readonly kind = 'lyria' as const;

  private creds: AuthorizedUserCreds | undefined;
  private accessToken = '';
  private tokenExpiresAt = 0;

  constructor(
    private readonly projectId: string,
    private readonly credentialsPath: string,
    private readonly location: string = 'us-central1',
    private readonly model: string = LYRIA_MODEL,
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  /** Synchronous constructor: refuses only when the ADC environment is absent.
   *  The credentials file itself is loaded lazily on the first synthesize so
   *  a missing/unreadable file surfaces as AUTH with zero network calls. */
  static fromConfig(
    cfg: Pick<StudioConfig, 'vertexLocation'> & Partial<StudioConfig>,
    fetchFn: FetchLike = fetch,
    env: Record<string, string | undefined> = process.env,
  ): LyriaMusicLane {
    const projectId = (cfg.gcpProjectId ?? env.GCP_PROJECT_ID)?.trim();
    if (!projectId) {
      throw errAuth(
        'GCP_PROJECT_ID is not set',
        'set GCP_PROJECT_ID in .env (with GOOGLE_APPLICATION_CREDENTIALS) for the Lyria music lane',
      );
    }
    const adcPath = (cfg.googleApplicationCredentials ?? env.GOOGLE_APPLICATION_CREDENTIALS)?.trim();
    if (!adcPath) {
      throw errAuth(
        'GOOGLE_APPLICATION_CREDENTIALS is not set',
        'set GOOGLE_APPLICATION_CREDENTIALS or run gcloud auth application-default login',
      );
    }
    const location = env.LYRIA_LOCATION?.trim() || cfg.vertexLocation || 'us-central1';
    const model = env.LYRIA_MODEL?.trim() || LYRIA_MODEL;
    return new LyriaMusicLane(projectId, adcPath, location, model, fetchFn);
  }

  price(_req: MusicLaneRequest): number {
    return LYRIA_CLIP_USD;
  }

  private endpointUrl(): string {
    return `https://${this.location}-aiplatform.googleapis.com/v1/projects/${this.projectId}/locations/${this.location}/publishers/google/models/${this.model}:predict`;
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

  async synthesize(req: MusicLaneRequest): Promise<MusicArtifact> {
    if (!req.prompt.trim()) {
      throw errValidation('prompt text is required for music synthesis', 'provide a non-empty music prompt');
    }
    const token = await this.ensureToken();
    const body = {
      instances: [
        {
          prompt: req.prompt.trim(),
          negative_prompt: req.negativePrompt?.trim() || LYRIA_NEGATIVE_PROMPT,
        },
      ],
      parameters: { sample_count: 1 },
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
        `Lyria music endpoint unreachable (${(e as Error).message})`,
        'retry; if it persists check status.cloud.google.com',
      );
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw errAuth(
          `Lyria music rejected credentials (${res.status}): ${raw.slice(0, 300)}`,
          'verify the Vertex AI API is enabled on the GCP project and refresh ADC consent',
        );
      }
      if (res.status === 429) {
        throw errLaneDown(
          `Lyria music quota/rate limited (429): ${raw.slice(0, 200)}`,
          'retry shortly; if it persists raise the project quota',
        );
      }
      if (res.status >= 400 && res.status < 500) {
        throw errValidation(
          `Lyria music rejected the request (${res.status}): ${raw.slice(0, 300)}`,
          'check the music prompt (and safety filters) and retry',
        );
      }
      throw errLaneDown(`Lyria music endpoint error (${res.status}): ${raw.slice(0, 200)}`, 'retry shortly');
    }

    let json: PredictBody;
    try {
      json = JSON.parse(raw) as PredictBody;
    } catch {
      throw errLaneDown('Lyria music returned malformed JSON', 'retry; if it persists the API contract may have changed');
    }

    const pred = json.predictions?.[0];
    const b64 = pred?.bytesBase64Encoded ?? pred?.audioContent ?? pred?.audio;
    if (!b64) {
      throw errLaneDown('Lyria music response has no audio bytes', 'retry the generation; if it persists soften the prompt');
    }
    const decoded = Buffer.from(b64, 'base64');
    if (
      decoded.length < 44
      || decoded.subarray(0, 4).toString('ascii') !== 'RIFF'
      || decoded.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      throw errLaneDown('Lyria music returned a payload that is not a RIFF/WAVE file', 'retry the generation');
    }
    const audioData = unwrapLyriaWav(decoded);

    return {
      audioData,
      mimeType: 'audio/wav',
      costUsd: this.price(req),
      durationS: wavDurationSeconds(audioData),
    };
  }
}
