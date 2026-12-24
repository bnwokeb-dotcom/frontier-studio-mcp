import { randomUUID } from 'node:crypto';
import type {
  FetchLike,
  ImageArtifact,
  ImageLane,
  ImageLaneRequest,
  LaneCapabilities,
  LaneInteraction,
  LaneStatus,
} from './types.js';

/** Single honest per-image price: the backend does not sell size tiers. */
export const GENERATE_PRICE_USD = 0.0336;

export type { LaneCapabilities } from './types.js';

/**
 * AdLab Generate API lane — the Cloud Run "ADC app" (SA sa-adlab-api on
 * toolzhub-studio, Vertex via ADC/service account) exposed to the MCP.
 *
 * Capability truth: the deployed service accepts ONLY { prompt } and returns
 * whatever the model chose. So this lane declares what it can really do,
 * prices every supported size the same (no unhonoured upcharge), and REJECTS
 * requests it cannot honour rather than silently ignoring them.
 */
export class GenerateLane implements ImageLane {
  readonly name = 'generate';
  readonly cameraVocabulary = 'prose' as const;
  readonly capabilities: LaneCapabilities = {
    sizes: ['1K', '2K'],
    aspects: ['16:9', '9:16', '1:1'],
    refImages: false,
  };

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private readonly images = new Map<string, string>();
  private readonly prices = new Map<string, number>();

  constructor(baseUrl: string, apiKey: string, fetchFn: FetchLike = fetch) {
    if (/^AQ\./.test(apiKey)) {
      throw new Error('API keys (AQ.…) are not valid here — pass the Generate API bearer key, not a Vertex API key');
    }
    if (!/^https?:\/\//.test(baseUrl)) {
      throw new Error(`Generate API base URL must be absolute, got "${baseUrl}"`);
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): GenerateLane {
    if (!env.GENERATE_API_URL) throw new Error('GENERATE_API_URL must be set to use the Generate lane');
    if (!env.GENERATE_API_KEY) throw new Error('GENERATE_API_KEY must be set to use the Generate lane');
    return new GenerateLane(env.GENERATE_API_URL, env.GENERATE_API_KEY);
  }

  price(_req: ImageLaneRequest): number {
    return GENERATE_PRICE_USD;
  }

  async submit(req: ImageLaneRequest): Promise<LaneInteraction> {
    if (!this.capabilities.sizes.includes(req.imageSize)) {
      throw new Error(`unsupported image size "${req.imageSize}" — Generate API supports ${this.capabilities.sizes.join(', ')}`);
    }
    if (!this.capabilities.aspects.includes(req.aspectRatio)) {
      throw new Error(`unsupported aspect "${req.aspectRatio}" — Generate API supports ${this.capabilities.aspects.join(', ')}`);
    }
    if (!this.capabilities.refImages && req.refImages.length > 0) {
      throw new Error('reference images are not supported by the Generate API lane');
    }
    const res = await this.fetchFn(`${this.baseUrl}/v1/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ prompt: req.prompt }),
    });
    const raw = await res.text();
    let body: { image?: string; error?: string } = {};
    try {
      body = JSON.parse(raw);
    } catch {
      /* non-JSON error body falls through to the error below */
    }
    if (!res.ok) {
      throw new Error(`Generate API ${res.status}: ${body.error ?? raw.slice(0, 120)}`);
    }
    if (!body.image) throw new Error('Generate API returned no image');
    const id = randomUUID();
    this.images.set(id, body.image);
    this.prices.set(id, GENERATE_PRICE_USD);
    return { interactionId: id };
  }

  async status(ref: LaneInteraction): Promise<LaneStatus> {
    return { done: true, interactionId: ref.interactionId };
  }

  async result(ref: LaneInteraction): Promise<ImageArtifact> {
    const uri = this.images.get(ref.interactionId);
    if (!uri) throw new Error(`no cached image for interaction ${ref.interactionId}`);
    const m = /^data:([^;]+);base64,(.+)$/.exec(uri);
    if (!m) throw new Error('cached image is not a base64 data URI');
    return {
      data: Buffer.from(m[2], 'base64'),
      mimeType: m[1],
      interactionId: ref.interactionId,
      priceUsd: this.prices.get(ref.interactionId) ?? GENERATE_PRICE_USD,
    };
  }
}
