export type ImageSize = '1K' | '2K' | '4K';

export interface ImageLaneRequest {
  prompt: string;
  /** Reference images; max 14, enforced by the caller. */
  refImages: { data: Buffer; mimeType: string }[];
  /** e.g. '16:9' */
  aspectRatio: string;
  imageSize: ImageSize;
  previousInteractionId?: string;
  background?: 'transparent' | 'opaque' | 'auto'; // Nano Banana 3 native alpha
  thinkingLevel?: 'minimal' | 'medium' | 'high'; // NB3/Pro thinking config
}

export interface LaneInteraction {
  interactionId: string;
}

export interface LaneStatus {
  done: boolean;
  interactionId: string;
}

export interface ImageArtifact {
  data: Buffer;
  mimeType: string;
  interactionId: string;
  priceUsd: number;
}

export interface LaneCapabilities {
  sizes: string[];
  aspects: string[];
  refImages: boolean;
}

export interface ImageLane {
  /** Ledger lane name: 'gemini' or 'generate'. */
  readonly name: string;
  readonly cameraVocabulary: 'prose';
  /** Optional capability truth: absent means the lane honours every request shape. */
  readonly capabilities?: LaneCapabilities;
  price(req: ImageLaneRequest): number;
  submit(req: ImageLaneRequest): Promise<LaneInteraction>;
  /** Images are synchronous: always `{ done: true }`. */
  status(ref: LaneInteraction): Promise<LaneStatus>;
  result(ref: LaneInteraction): Promise<ImageArtifact>;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  /** Binary bodies (video content download); the image lane never calls it. */
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;
