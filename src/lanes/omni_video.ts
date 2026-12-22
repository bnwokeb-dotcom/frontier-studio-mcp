// src/lanes/omni_video.ts — Gemini Omni Flash 1.2 lane via Interactions API (Task 9).
// Operator-locked stack: Omni at 720p default. Auth = ADC authorized_user
// OAuth2 (Vertex rejects API keys). Pricing from official docs fetched
// 2026-12-12: output video $12/1M tokens; tokens/sec by resolution
// 360p=1931, 720p=5792, 1080p=8688, 4K=17376 (effective $0.023/$0.070/$0.104/$0.209 per s).
import { Buffer } from 'node:buffer';
import type { StudioConfig } from '../config.js';
import { errAuth, errJobFailed, errLaneDown, errValidation } from '../errors.js';
import { loadAuthorizedUserCreds, refreshAdcAccessToken, type AuthorizedUserCreds } from './adc.js';
import { compressImageForUpload } from '../media/image_compress.js';
import { gcsDownloadUrl, isValidGcsPrefix, parseGcsUri } from './gcs.js';
import type { FetchLike } from './types.js';
import type { VideoArtifact, VideoJobRef, VideoJobStatus, VideoLane, VideoLaneRequest, VideoQuality } from './video.js';

export const OMNI_MODEL = 'gemini-omni-1.2-flash';
const TOKENS_PER_SECOND: Record<string, number> = { '360p': 1931, '720p': 5792, '1080p': 8688, '4k': 17376 };
const VIDEO_TOKEN_USD_PER_TOKEN = 12 / 1_000_000;

function resolutionForQuality(q: VideoQuality): string {
  switch (q) {
    case 'turbo': return '360p';
    case 'max': case '2K': return '1080p';
    case '4K': case 'ultra': return '4k';
    default: return '720p';
  }
}

interface InteractionBody {
  id?: string;
  status?: string;
  error?: { message?: string };
  usage?: { output_tokens_by_modality?: Array<{ modality?: string; tokens?: number }> };
  steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; uri?: string; mime_type?: string }> }>;
}

export class OmniVideoLane implements VideoLane {
  readonly cameraVocabulary = 'named' as const;

  private accessToken = '';
  private tokenExpiresAt = 0;
  private interactions = new Map<string, InteractionBody>();
  private submitted = new Map<string, { durationS: number; quality: VideoQuality }>();

  constructor(
    private projectId: string,
    private creds: AuthorizedUserCreds,
    private fetchFn: FetchLike = fetch,
    private location = 'global',
    private model = OMNI_MODEL,
    /** When set (e.g. gs://bucket/prefix/), video is delivered to GCS as a
     *  URI instead of inline base64. Inline responses embed the 4MB video in
     *  every poll body — at ~50KB/s that made one GET take ~100s. */
    private gcsUri?: string,
    /** Per-request fetch timeout (ms), read from OMNI_FETCH_TIMEOUT_MS in fromConfig. */
    private fetchTimeoutMs = 180_000,
  ) {
    if (gcsUri !== undefined && !isValidGcsPrefix(gcsUri)) {
      throw errValidation(
        `OMNI_GCS_URI must be a gs://bucket/prefix/ path (got "${gcsUri}")`,
        'set OMNI_GCS_URI to a writable GCS prefix ending in /, e.g. gs://my-bucket/omni/',
      );
    }
  }

  static async fromConfig(
    cfg: StudioConfig,
    fetchFn: FetchLike = fetch,
    env: Record<string, string | undefined> = process.env,
  ): Promise<OmniVideoLane> {
    const projectId = (cfg.gcpProjectId ?? env.GCP_PROJECT_ID)?.trim();
    if (!projectId) throw errAuth('GCP_PROJECT_ID is not set', 'set GCP_PROJECT_ID in .env for the Omni lane');
    const adcPath = (cfg.googleApplicationCredentials ?? env.GOOGLE_APPLICATION_CREDENTIALS)?.trim();
    if (!adcPath) {
      throw errAuth('GOOGLE_APPLICATION_CREDENTIALS is not set', 'set GOOGLE_APPLICATION_CREDENTIALS or run gcloud auth application-default login');
    }
    const creds = await loadAuthorizedUserCreds(adcPath);
    const gcsUri = env.OMNI_GCS_URI?.trim() || undefined;
    const rawTimeout = Number(env.OMNI_FETCH_TIMEOUT_MS);
    const fetchTimeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 1000 ? rawTimeout : 180_000;
    return new OmniVideoLane(
      projectId,
      creds,
      fetchFn,
      'global',
      env.OMNI_VIDEO_MODEL?.trim() || OMNI_MODEL,
      gcsUri,
      fetchTimeoutMs,
    );
  }

  private timeoutMs(): number {
    return this.fetchTimeoutMs;
  }

  /** Run a fetch + body read, converting network/timeout failures into a
   *  structured LANE_DOWN error (guard() only maps StudioError). */
  private async fetchWithTimeout<T>(
    what: string,
    fn: (signal: AbortSignal) => Promise<T>,
    hint = 'retry shortly',
  ): Promise<T> {
    try {
      return await fn(AbortSignal.timeout(this.timeoutMs()));
    } catch (e) {
      const err = e as { name?: string; message?: string };
      const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
      throw errLaneDown(
        timedOut
          ? `Omni ${what} timed out after ${this.timeoutMs()}ms`
          : `Omni ${what} failed: ${err.message ?? String(e)}`,
        hint,
      );
    }
  }

  private async ensureToken(): Promise<string> {
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt) {
      const tok = await refreshAdcAccessToken(this.creds, this.fetchFn);
      this.accessToken = tok.access_token;
      this.tokenExpiresAt = Date.now() + (tok.expires_in - 60) * 1000;
    }
    return this.accessToken;
  }

  private interactionsUrl(): string {
    return `https://aiplatform.googleapis.com/v1beta1/projects/${this.projectId}/locations/${this.location}/interactions`;
  }

  async verifyModel(): Promise<string> {
    // Pinned model id; catalog/auth/billing failures surface at submit as
    // AUTH errors (verify here only proves token acquisition path is wired).
    return this.model;
  }

  estimatePrice(req: VideoLaneRequest): number {
    const tps = TOKENS_PER_SECOND[resolutionForQuality(req.quality)] ?? TOKENS_PER_SECOND['720p'];
    return Math.round(tps * req.durationS * VIDEO_TOKEN_USD_PER_TOKEN * 10000) / 10000;
  }

  private validateRequest(req: VideoLaneRequest): void {
    if (req.prompt.length > 8000) {
      throw errValidation(`prompt is ${req.prompt.length} chars (Omni cap 8000)`, 'shorten the action text — descriptors are verbatim law');
    }
    if (!Number.isInteger(req.durationS) || req.durationS < 3 || req.durationS > 15) {
      throw errValidation(`Omni duration must be whole seconds 3-15 (got ${req.durationS})`, 'set duration_s between 3 and 15; extend via a chained render for longer');
    }
    if (req.aspectRatio !== '16:9' && req.aspectRatio !== '9:16') {
      throw errValidation(
        `Omni serves 16:9 and 9:16 only (got "${req.aspectRatio}")`,
        'render at 16:9 and crop to 2.39:1 in the grade, or use the vultr lane for 21:9',
      );
    }
    if (req.referenceImages && req.referenceImages.length > 6) {
      throw errValidation(
        `Omni accepts at most 6 reference images (got ${req.referenceImages.length})`,
        'keep the strongest 6: character identity sheets first, then location/prop',
      );
    }
    if (req.referenceImages?.length && (req.firstFrame || req.lastFrame)) {
      throw errValidation(
        'reference images and first/last frame are different Omni modes — pass one or the other',
        'use reference images for identity consistency, or first/last frame for keyframe bridging',
      );
    }
  }

  async submit(req: VideoLaneRequest): Promise<VideoJobRef> {
    this.validateRequest(req);
    if ((req.referenceVideos?.length ?? 0) > 3) {
      throw errValidation(`Omni accepts at most 3 reference videos (got ${req.referenceVideos!.length})`, 'keep the strongest previz/motion reference only');
    }
    const token = await this.ensureToken();
    const input: Array<Record<string, unknown>> = [];
    // Large frames are downscaled before upload: the API echoes the input
    // image base64 in every poll response, so a 1MB payload costs ~30s/poll.
    if (req.firstFrame) {
      const frame = await compressImageForUpload(req.firstFrame);
      input.push({ type: 'image', data: frame.data.toString('base64'), mime_type: frame.mimeType });
    }
    if (req.lastFrame) {
      const frame = await compressImageForUpload(req.lastFrame);
      input.push({ type: 'image', data: frame.data.toString('base64'), mime_type: frame.mimeType });
    }
    for (const ri of req.referenceImages ?? []) {
      const ref = await compressImageForUpload(ri, { quality: 5 });
      input.push({ type: 'image', data: ref.data.toString('base64'), mime_type: ref.mimeType });
    }
    for (const rv of req.referenceVideos ?? []) {
      input.push({ type: 'video', data: rv.data.toString('base64'), mime_type: rv.mimeType });
    }
    input.push({ type: 'text', text: req.prompt });

    const body = {
      model: this.model,
      background: true,
      store: true,
      input,
      response_format: {
        type: 'video',
        delivery: this.gcsUri ? 'uri' : 'inline',
        ...(this.gcsUri ? { gcs_uri: this.gcsUri } : {}),
        aspect_ratio: req.aspectRatio,
        resolution: resolutionForQuality(req.quality),
        duration: `${req.durationS}s`,
      },
      ...(req.seed !== undefined || req.referenceImages?.length
        ? {
            generation_config: {
              ...(req.seed !== undefined ? { seed: req.seed } : {}),
              ...(req.referenceImages?.length ? { video_config: { task: 'reference_to_video' } } : {}),
            },
          }
        : {}),
    };
    const { res, raw } = await this.fetchWithTimeout('submit', async (signal) => {
      const res = await this.fetchFn(this.interactionsUrl(), {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
      return { res, raw: await res.text() };
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        const billing = /billing/i.test(raw);
        throw errAuth(
          `Omni rejected credentials (${res.status})${billing ? ' — billing is not enabled on the GCP project' : ''}`,
          billing ? 'enable billing on the configured GCP project, then retry' : 'refresh ADC consent and verify Vertex AI permissions',
        );
      }
      if (res.status >= 400 && res.status < 500) {
        throw errValidation(`Omni rejected video request: ${raw.slice(0, 300)}`, 'verify model id, aspect ratio, duration, and frame payloads');
      }
      throw errLaneDown(`Omni endpoint error (${res.status}): ${raw.slice(0, 200)}`, 'retry shortly');
    }
    const parsed = JSON.parse(raw) as InteractionBody;
    if (!parsed.id) throw errLaneDown('Omni submit returned no interaction id', 'retry; if it persists, the API contract may have changed');
    this.interactions.set(parsed.id, parsed);
    this.submitted.set(parsed.id, { durationS: req.durationS, quality: req.quality });
    return { jobId: parsed.id, durationS: req.durationS, quality: req.quality };
  }

  private async fetchInteraction(id: string): Promise<InteractionBody> {
    const token = await this.ensureToken();
    const { res, raw } = await this.fetchWithTimeout(
      'poll',
      async (signal) => {
        const res = await this.fetchFn(`${this.interactionsUrl()}/${id}`, {
          headers: { authorization: `Bearer ${token}` },
          signal,
        });
        return { res, raw: await res.text() };
      },
      'retry job_status',
    );
    if (!res.ok) throw errLaneDown(`Omni poll failed (${res.status}): ${raw.slice(0, 200)}`, 'retry job_status');
    const parsed = JSON.parse(raw) as InteractionBody;
    this.interactions.set(id, parsed);
    return parsed;
  }

  async status(ref: VideoJobRef): Promise<VideoJobStatus> {
    const body = await this.fetchInteraction(ref.jobId);
    if (body.error?.message || body.status === 'failed' || body.status === 'cancelled') {
      return { status: 'failed', progress: 100, errorVerbatim: body.error?.message ?? `interaction ${body.status}` };
    }
    if (body.status === 'completed') return { status: 'completed', progress: 100 };
    return { status: 'in_progress', progress: 50 };
  }

  async result(ref: VideoJobRef): Promise<VideoArtifact> {
    let body = this.interactions.get(ref.jobId);
    if (!body || body.status !== 'completed') body = await this.fetchInteraction(ref.jobId);
    if (body.error?.message || body.status === 'failed') {
      throw errJobFailed(body.error?.message ?? `interaction ${body.status}`, 'failed Omni jobs do not bill');
    }
    if (body.status !== 'completed') {
      throw errValidation('Omni interaction still running', 'poll job_status until completed');
    }
    // Only the model's own output is the artifact. With reference-video
    // conditioning the interaction also carries user_input steps containing
    // the previz mp4 — picking the first video part returned OUR reference
    // bytes instead of the render (found live on shot02, cost $0.278).
    const videoPart = (body.steps ?? [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .find((c) => c.type === 'video')
      ?? (body.steps ?? [])
        .flatMap((s) => s.content ?? [])
        .filter((c) => c.type === 'video')
        .at(-1);
    if (!videoPart) throw errLaneDown('Omni completed with zero video outputs', 're-run shot render');

    let data: Buffer;
    if (videoPart.data) {
      data = Buffer.from(videoPart.data, 'base64');
    } else if (videoPart.uri && parseGcsUri(videoPart.uri)) {
      const url = gcsDownloadUrl(videoPart.uri)!;
      const token = await this.ensureToken();
      const dl = await this.fetchWithTimeout(
        'GCS download',
        async (signal) => {
          const res = await this.fetchFn(url, {
            headers: { authorization: `Bearer ${token}` },
            signal,
          });
          return { res, buf: res.ok && res.arrayBuffer ? Buffer.from(await res.arrayBuffer()) : undefined };
        },
        'check bucket/object permissions',
      );
      if (!dl.res.ok || !dl.buf) throw errLaneDown(`GCS download failed (${dl.res.status})`, 'check bucket/object permissions');
      data = dl.buf;
    } else if (videoPart.uri && /^https?:\/\//i.test(videoPart.uri)) {
      // Signed URL delivery — no bearer header (signed URLs reject extra auth on some backends).
      const uri = videoPart.uri;
      const dl = await this.fetchWithTimeout(
        'URI download',
        async (signal) => {
          const res = await this.fetchFn(uri, { signal });
          return { res, buf: res.ok && res.arrayBuffer ? Buffer.from(await res.arrayBuffer()) : undefined };
        },
        'check the returned video URI',
      );
      if (!dl.res.ok || !dl.buf) throw errLaneDown(`URI download failed (${dl.res.status})`, 'check the returned video URI');
      data = dl.buf;
    } else {
      throw errLaneDown('Omni returned no inline video data and no gs:// or https:// uri', 're-run shot render');
    }

    const videoTokens = body.usage?.output_tokens_by_modality?.find((u) => u.modality === 'video')?.tokens;
    const meta = this.submitted.get(ref.jobId) ?? {
      durationS: ref.durationS ?? 5,
      quality: ref.quality ?? 'standard',
    };
    const costUsd = videoTokens !== undefined
      ? Math.round(videoTokens * VIDEO_TOKEN_USD_PER_TOKEN * 10000) / 10000
      : this.estimatePrice({ prompt: '', durationS: meta.durationS, aspectRatio: '16:9', quality: meta.quality });
    return { data, jobId: ref.jobId, costUsd, hasAudio: true };
  }
}
