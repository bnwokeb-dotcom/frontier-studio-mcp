import { loadAuthorizedUserCreds, refreshAdcAccessToken, type AuthorizedUserCreds } from './adc.js';
import type { StudioConfig } from '../config.js';
import { errAuth, errLaneDown, errNotFound, errValidation } from '../errors.js';
import type {
  FetchLike,
  ImageArtifact,
  ImageLane,
  ImageLaneRequest,
  LaneInteraction,
  LaneStatus,
} from './types.js';

export const GEMINI_PRICES: Record<'1K' | '2K' | '4K', number> = {
  '1K': 0.134,
  '2K': 0.134,
  '4K': 0.24,
};

/** Nano Banana 3 per-image USD (official pricing, fetched 2026-12-12). */
export const NB3_PRICES: Record<'1K' | '2K' | '4K', number> = {
  '1K': 0.0336,
  '2K': 0.0504,
  '4K': 0.113,
};
export const NB3_MODEL = 'gemini-nano-banana-3';

/** The parts of an Interactions API response body this lane reads. */
interface GeminiResponseBody {
  interaction?: { id?: string };
  id?: string;
  output_image?: { mime_type?: string; data?: string };
  steps?: Array<{
    type?: string;
    output?: Array<{ type?: string; mime_type?: string; data?: string }>;
  }>;
}

interface ImageBlock {
  mime_type?: string;
  data?: string;
}

/**
 * Gemini image lane over the Interactions API (synchronous image generation).
 * The submit response body is cached verbatim; `result()` reads it back, so
 * no polling or GET endpoints are ever invented.
 */
export class GeminiLane implements ImageLane {
  static readonly ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  static readonly MODEL = 'gemini-3-pro-image';
  static readonly API_REVISION = '2026-05-20';

  readonly name = 'gemini';
  readonly cameraVocabulary = 'prose' as const;

  private cache = new Map<string, GeminiResponseBody>();
  private priceCache = new Map<string, number>();

  constructor(
    private credential: string,
    private fetchFn: FetchLike = fetch,
    private bearer = false,
    private model: string = GeminiLane.MODEL,
  ) {}

  static fromConfig(cfg: StudioConfig): GeminiLane {
    if (!cfg.geminiApiKey) {
      throw errAuth('GEMINI_API_KEY is not set', 'set GEMINI_API_KEY in the environment, then retry');
    }
    return new GeminiLane(cfg.geminiApiKey);
  }

  /**
   * Resolves a GeminiLane using explicit GEMINI_API_KEY first, falling back to
   * GOOGLE_APPLICATION_CREDENTIALS (ADC) when present in config/environment.
   */
  static async fromConfigOrAdc(
    cfg: StudioConfig,
    fetchFn: FetchLike = fetch,
    env: Record<string, string | undefined> = process.env,
  ): Promise<GeminiLane> {
    const model = env.GEMINI_IMAGE_MODEL?.trim() || GeminiLane.MODEL;
    if (cfg.geminiApiKey) {
      return new GeminiLane(cfg.geminiApiKey, fetchFn, false, model);
    }
    const adcPath = (cfg.googleApplicationCredentials ?? env.GOOGLE_APPLICATION_CREDENTIALS)?.trim();
    if (adcPath) {
      const lane = await GeminiLane.fromAdc(adcPath, fetchFn);
      lane.model = model;
      return lane;
    }
    throw errAuth(
      'GEMINI_API_KEY is not set',
      'set GEMINI_API_KEY or GOOGLE_APPLICATION_CREDENTIALS in the environment, then retry',
    );
  }

  // ADC path (Google Cloud org policies that disallow API keys): read the
  // authorized_user credentials file gcloud writes, exchange the refresh token
  // for an access token, and send it as a Bearer header instead of an API key.
  // The access token is cached per lane instance until 60s before expiry.
  static async fromAdc(credentialsPath: string, fetchFn: FetchLike = fetch): Promise<GeminiLane> {
    const creds = await loadAuthorizedUserCreds(credentialsPath);
    const token = await refreshAdcAccessToken(creds, fetchFn);
    const lane = new GeminiLane(token.access_token, fetchFn, true);
    lane.adcCreds = creds;
    lane.tokenExpiresAt = Date.now() + (token.expires_in - 60) * 1000;
    return lane;
  }

  private adcCreds?: AuthorizedUserCreds;
  private tokenExpiresAt = 0;

  // ADC lane: reuse the cached token; re-exchange when within 60s of expiry.
  private async ensureCredential(): Promise<string> {
    if (this.bearer && this.adcCreds && Date.now() >= this.tokenExpiresAt) {
      const token = await refreshAdcAccessToken(this.adcCreds, this.fetchFn);
      this.credential = token.access_token;
      this.tokenExpiresAt = Date.now() + (token.expires_in - 60) * 1000;
    }
    return this.credential;
  }

  price(req: ImageLaneRequest): number {
    return (this.model === NB3_MODEL ? NB3_PRICES : GEMINI_PRICES)[req.imageSize];
  }

  async submit(req: ImageLaneRequest): Promise<LaneInteraction> {
    const body = {
      model: this.model,
      input: [
        { type: 'text', text: req.prompt },
        ...req.refImages.map((r) => ({
          type: 'image',
          mime_type: r.mimeType,
          data: r.data.toString('base64'),
        })),
      ],
      response_format: {
        type: 'image',
        mime_type: 'image/png',
        aspect_ratio: req.aspectRatio,
        image_size: req.imageSize,
        ...(req.background ? { background: req.background } : {}),
      },
      ...(req.thinkingLevel ? { generation_config: { thinking_level: req.thinkingLevel } } : {}),
      ...(req.previousInteractionId
        ? { previous_interaction_id: req.previousInteractionId }
        : {}),
    };

    let res: Awaited<ReturnType<FetchLike>>;
    let raw: string;
    const credential = await this.ensureCredential();
    try {
      res = await this.fetchFn(GeminiLane.ENDPOINT, {
        method: 'POST',
        headers: {
          ...(this.bearer
            ? { authorization: `Bearer ${credential}` }
            : { 'x-goog-api-key': credential }),
          'content-type': 'application/json',
          'Api-Revision': GeminiLane.API_REVISION,
        },
        body: JSON.stringify(body),
      });
      raw = await res.text();
    } catch (e) {
      throw errLaneDown(
        `Gemini unreachable (${e instanceof Error ? e.message : String(e)})`,
        'retry; if it persists check status.google.com',
      );
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw errAuth('Gemini rejected the API key', 'check GEMINI_API_KEY in the environment, then retry');
      }
      if (res.status >= 400 && res.status < 500) {
        throw errValidation(
          `Gemini rejected the request: ${this.providerError(raw)}`,
          'check aspect_ratio / image_size / reference count (max 14)',
        );
      }
      throw errLaneDown(
        `Gemini unreachable (HTTP ${res.status})`,
        'retry; if it persists check status.google.com',
      );
    }

    let json: GeminiResponseBody;
    try {
      json = JSON.parse(raw) as GeminiResponseBody;
    } catch {
      throw errLaneDown(
        'Gemini returned malformed JSON (unexpected response shape)',
        'retry; if it persists check status.google.com',
      );
    }
    if (json == null || typeof json !== 'object') {
      throw errLaneDown(
        'Gemini response is not a JSON object (unexpected response shape)',
        'retry; if it persists the API contract may have changed',
      );
    }
    const id = json.interaction?.id ?? json.id;
    if (!id || typeof id !== 'string') {
      throw errLaneDown(
        'Gemini response has no interaction id (unexpected response shape)',
        'retry; if it persists the API contract may have changed',
      );
    }
    this.cache.set(id, json);
    this.priceCache.set(id, this.price(req));
    return { interactionId: id };
  }

  async status(ref: LaneInteraction): Promise<LaneStatus> {
    // Images are synchronous — submit already holds the finished artifact.
    return { done: true, interactionId: ref.interactionId };
  }

  async result(ref: LaneInteraction): Promise<ImageArtifact> {
    const body = this.cache.get(ref.interactionId);
    if (!body) {
      throw errNotFound('interaction not in this session', 're-generate; images are cached per submit');
    }

    if (typeof body.output_image?.data === 'string') {
      return {
        data: Buffer.from(body.output_image.data, 'base64'),
        mimeType: body.output_image.mime_type ?? 'image/png',
        interactionId: ref.interactionId,
        priceUsd: this.lastPrice(ref.interactionId),
      };
    }

    const block = this.findImageBlock(body);
    if (!block || typeof block.data !== 'string') {
      throw errLaneDown(
        'no image in the Gemini response',
        'retry the generation; if it persists simplify the prompt',
      );
    }
    return {
      data: Buffer.from(block.data, 'base64'),
      mimeType: block.mime_type ?? 'image/png',
      interactionId: ref.interactionId,
      priceUsd: this.lastPrice(ref.interactionId),
    };
  }

  /** First `model_output` step containing an image block; non-array shapes yield none. */
  private findImageBlock(body: GeminiResponseBody): ImageBlock | undefined {
    if (!Array.isArray(body.steps)) return undefined;
    for (const step of body.steps) {
      if (step?.type !== 'model_output') continue;
      if (!Array.isArray(step.output)) continue;
      const block = step.output.find((b) => b?.type === 'image' && typeof b.data === 'string');
      if (block) return block;
    }
    return undefined;
  }

  private lastPrice(interactionId: string): number {
    return this.priceCache.get(interactionId) ?? 0;
  }

  private providerError(raw: string): string {
    try {
      const json = JSON.parse(raw) as { error?: { message?: string } };
      if (typeof json.error?.message === 'string') return json.error.message;
    } catch {
      // not JSON — fall through to the raw body text
    }
    return raw;
  }
}

/**
 * Opt-in image lane selection. Default is unchanged: the Gemini lane.
 * Set IMAGE_LANE=generate (+ GENERATE_API_URL/GENERATE_API_KEY) to route
 * through the Cloud Run AdLab Generate API ("ADC app").
 */
export async function createImageLane(
  cfg: StudioConfig,
  env: Record<string, string | undefined> = process.env,
): Promise<ImageLane> {
  if (env.IMAGE_LANE === 'generate') {
    const { GenerateLane } = await import('./generate.js');
    return GenerateLane.fromEnv(env);
  }
  return GeminiLane.fromConfigOrAdc(cfg);
}
