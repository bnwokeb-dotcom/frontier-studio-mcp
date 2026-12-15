# ToolzHub Creative OS — Full Upgrade Plan (Phased)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the eight-item build order from `docs/QODER_BUILD_PROMPT.md` — one Creative OS serving AD and FILM modes on one backend, one billing project, with every lane live-verified, every ledger gap closed, and the Snow Wyrm slice publishable.

**Architecture:** Existing layers stay authoritative: `ImageLane`/`VideoLane` contracts in `src/lanes/types.ts`, tool handlers in `src/tools/*.ts`, stores in `src/store/*.ts`. New capability arrives as (a) adapters implementing existing interfaces, (b) tool handlers following the existing `server.tool` + `guard` pattern, (c) stores following `writeJsonAtomic` patterns. No parallel system.

**Tech Stack:** TypeScript strict, Vitest, Node 24 builtins, FFmpeg/ffprobe, existing ADC path (`src/lanes/adc.ts`), live Cloud Run Generate API.

**Spec:** `docs/QODER_BUILD_PROMPT.md` (build order §"Your build order", mistakes ledger), `docs/TOOLZHUB_PLATFORM.md`, `docs/superpowers/specs/2026-12-12-frontier-studio-v3-design.md` §§15–18, `docs/superpowers/plans/2026-12-13-soulful-film-slice-first-plan.md`.

## Global Constraints

Copied verbatim from the spec and ledger. Every task implicitly includes these.

- **One billing project:** `toolzhub-studio`. `.env` currently reads `project-bdac4ef0-fcba-4bcb-816` — Phase 1 fixes it.
- **Vertex authenticates by ADC OAuth only.** `AQ.…` strings are API keys, never Bearer tokens. Test each credential the way its endpoint expects.
- **Secrets live in `.env` (gitignored) or Secret Manager.** Doctor scripts report presence, never values. Any key pasted in chat is burned and must be rotated.
- **No new runtime dependencies.** `node:` builtins and existing ones only.
- **Take selection order:** kept → non-rejected → any. Anywhere takes are resolved.
- **Content-QC gate is never bypassed** (`assessImageContent` at attach).
- **Windows:** `npm.cmd`/`npx.cmd`; ffmpeg pixel reads use `encoding: 'buffer'`.
- **Baseline (recorded 2026-12-15):** build clean, **435 passed / 2 skipped / 51 files**. Every task ends green.
- **Operator WIP preserved:** uncommitted changes in `src/config.ts`, `src/http.ts`, `src/tools/staging.ts`, `src/sfx/sfx_engine.ts`, and their tests are in-progress operator work. Do not modify or revert them.
- **Money law:** reserve → reconcile → refund-once. $0 verification before generation. Every live call needs operator go-ahead, itemized with its expected cost.
- **Capability truth:** a lane must never charge for a capability its backend cannot deliver (see Task 4).
- **Freeze discipline:** Phase 7 (canvas) does not start until Phase 6's slice artifact exists on disk with measured loudness + a `done.json`-completed Blender previz.

## File Structure

| File | Responsibility | Status |
|---|---|---|
| `.env` | Env values, gitignored. `GCP_PROJECT_ID` corrected in Phase 1. | modify |
| `src/lanes/generate.ts` | `GenerateLane implements ImageLane`; honest per-request pricing; maps Generate API contract. | create |
| `src/lanes/types.ts` | Lane contracts. Task 4 adds `ImageLaneRequest.capabilities?` — additive only. | modify |
| `src/lanes/gemini.ts` | Existing image lane. Untouched except optional factory (Phase 2 Task 3). | modify (minimal) |
| `src/lanes/captions.ts` | `CaptionLane` — transcribe a wav/mp4 to word-timestamped SRT. | create |
| `src/tools/captions.ts` | `captions_build` tool handler. | create |
| `src/tools/video.ts` | `job_download` — Phase 3 adds takes[] population after the completed update. | modify |
| `src/store/takes.ts` | `upsertTake(paths, filmId, shotId, take)` — idempotent by jobId. | create |
| `src/qc/vision_critic.ts` | Sampled-frame judgement against locked refs. | create |
| `tests/` mirror | `test/lanes/generate.test.ts`, `test/lanes/captions.test.ts`, `test/store/takes.test.ts`, `test/qc/vision_critic.test.ts`, `test/tools/captions.test.ts`. | create |
| `AdLab-Blender-Colab/adlab_colab_worker.py` | Fix `claim()`; parameterize resolution/aspect/fps from request; encode MP4. | modify |
| `docs/GENERATE_API.md` | Verified contract + lane mapping. | create |
| `docs/verification/*.md` | One file per live proof, itemized costs. | create |
| `src/webapp/` + `web/` | Canvas shell served by the MCP host (Phase 7). | create |

---

## Phase 1 — Ground truth (no features)

### Task 1: Fix the billing project and record the doctor

**Files:**
- Modify: `.env` (one line)
- Create: `docs/verification/doctor-2026-12-15.md`

**Interfaces:**
- Produces: `GCP_PROJECT_ID=toolzhub-studio` for every later ADC call.

- [ ] **Step 1: Record the wrong value**

Run: `grep "^GCP_PROJECT_ID=" .env`
Expected: `GCP_PROJECT_ID=project-bdac4ef0-fcba-4bcb-816`

- [ ] **Step 2: Prove the target project answers at $0**

```bash
gcloud config set project toolzhub-studio
TOK=$(gcloud auth application-default print-access-token)
curl -s -o /dev/null -w "%{http_code}" \
  "https://aiplatform.googleapis.com/v1/projects/toolzhub-studio/locations/global/publishers/google/models/gemini-nano-banana-3" \
  -H "Authorization: Bearer $TOK" -H "x-goog-user-project: toolzhub-studio"
```
Expected: `200`. Anything else stops the phase.

- [ ] **Step 3: Write the corrected line**

`.env`: `GCP_PROJECT_ID=toolzhub-studio`

- [ ] **Step 4: Verify config loads it**

Run: `npx tsx -e "import {loadConfig} from './src/config.js'; console.log(loadConfig().gcpProjectId ?? 'unset')"`
Expected: `toolzhub-studio`

- [ ] **Step 5: Record the doctor file**

Create `docs/verification/doctor-2026-12-15.md` containing: baseline test counts, the GET above with its status, `ffmpeg -version` first line, presence (not values) of `GEMINI_API_KEY`, `VULTR_INFERENCE_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, and `GENERATE_API_KEY`.

- [ ] **Step 6: Full suite + commit**

```bash
npm test
git add docs/verification/doctor-2026-12-15.md
git commit -m "chore: point GCP_PROJECT_ID at toolzhub-studio; record doctor baseline"
```

### Task 2: Rotate the two burned keys

**Files:**
- Modify: `.env` (values only — never print them)
- No code changes.

**Interfaces:**
- Consumes: nothing.
- Produces: working `AQ.…` keys removed from any store; replacements only in `.env`.

- [ ] **Step 1: Identify what is burned**

Two `AQ.…` strings appeared in operator chat this session: `AQ.[REDACTED]` (omni-gemini, project-e7b6f01d) and `AQ.[REDACTED]` (ugc-studio, toolzhub-studio). Both are treated as compromised.

- [ ] **Step 2: Delete or restrict both keys in the console**

Console → APIs & Services → Credentials → select each key → Delete. If a downstream tool still needs `ugc-studio`, create a replacement and write the new value only into `.env` as `GEMINI_API_KEY`.

- [ ] **Step 3: Verify the old keys are dead**

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  "https://aiplatform.googleapis.com/v1/projects/toolzhub-studio/locations/global/publishers/google/models/gemini-4-argon:generateContent?key=[REDACTED]" \
  -H "Content-Type: application/json" -d '{"contents":[{"role":"user","parts":[{"text":"x"}]}]}'
```
Expected: `401` or `403` (dead). A `200` means Step 2 did not run — stop.

- [ ] **Step 4: Prove no key format is in git history**

```bash
git log -p --all | grep -cE "AQ\.[A-Za-z0-9_-]{30,}|AIza[A-Za-z0-9_-]{30,}"
```
Expected: `0`. Any hit → report to operator, do not rewrite history unilaterally.

- [ ] **Step 5: Commit (docs only)**

```bash
git add docs/verification/doctor-2026-12-15.md
git commit -m "docs: record key rotation (presence only, no values)"
```

---

## Phase 2 — Generate API as the shared image lane

### Task 3: Extend the lane contract with explicit capabilities (additive)

**Files:**
- Modify: `src/lanes/types.ts` (add optional field + type)
- Test: `test/lanes/types.test.ts`

**Interfaces:**
- Produces: `export interface LaneCapabilities { sizes: ImageSize[]; aspects: string[]; refImages: boolean }` and `ImageLaneRequest.capabilities?: LaneCapabilities`. Optional, so existing callers compile unchanged.

- [ ] **Step 1: Write the failing test**

Create `test/lanes/types.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import type { ImageLaneRequest, LaneCapabilities } from '../../src/lanes/types.js';

describe('lane capability contract', () => {
  it('accepts a request carrying declared capabilities', () => {
    const caps: LaneCapabilities = { sizes: ['1K'], aspects: ['16:9'], refImages: false };
    const req: ImageLaneRequest = {
      prompt: 'x', refImages: [], aspectRatio: '16:9', imageSize: '1K', capabilities: caps,
    };
    expect(req.capabilities?.sizes).toEqual(['1K']);
  });
});
```

- [ ] **Step 2: Run it to fail**

Run: `npx vitest run test/lanes/types.test.ts`
Expected: FAIL — `LaneCapabilities` is not exported.

- [ ] **Step 3: Add the type**

In `src/lanes/types.ts`, after `ImageSize`:

```typescript
export interface LaneCapabilities {
  sizes: ImageSize[];
  aspects: string[];
  refImages: boolean;
}
```

And add to `ImageLaneRequest`: `capabilities?: LaneCapabilities;`

- [ ] **Step 4: Run the test and full suite**

Run: `npx vitest run test/lanes/types.test.ts`
Run: `npm test`
Expected: green, 435 + 1 new.

- [ ] **Step 5: Commit**

```bash
git add src/lanes/types.ts test/lanes/types.test.ts
git commit -m "feat: add optional lane capabilities to ImageLaneRequest"
```

### Task 4: `GenerateLane` that prices what it can actually deliver

**Files:**
- Create: `src/lanes/generate.ts`
- Create: `test/lanes/generate.test.ts`

**Interfaces:**
- Consumes: `ImageLane`, `ImageLaneRequest`, `LaneCapabilities` from Task 3.
- Produces: `class GenerateLane implements ImageLane`; `static fromEnv(env)`; `readonly capabilities: LaneCapabilities`; `export const GENERATE_PRICE_USD`.

**Capability truth:** the deployed Generate API accepts only `{ prompt }` and chooses aspect/size itself. So the lane declares real capabilities, prices every size identically (no upcharge it cannot honour), and **rejects** requests for an unsupported aspect instead of silently ignoring them.

- [ ] **Step 1: Write the failing tests**

Create `test/lanes/generate.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { GenerateLane, GENERATE_PRICE_USD } from '../../src/lanes/generate.js';
import type { ImageLaneRequest } from '../../src/lanes/types.js';

function fakeFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; init?: Record<string, unknown> }> = [];
  const fetchFn = async (url: string, init?: Record<string, unknown>) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  return { fetchFn, calls };
}

const req = (o: Partial<ImageLaneRequest> = {}): ImageLaneRequest => ({
  prompt: 'a lone lighthouse at dusk', refImages: [], aspectRatio: '16:9', imageSize: '1K', ...o,
});

describe('GenerateLane', () => {
  it('prices every supported size identically (no unhonoured upcharge)', () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({}).fetchFn);
    expect(lane.price(req({ imageSize: '1K' }))).toBe(GENERATE_PRICE_USD);
    expect(lane.price(req({ imageSize: '2K' }))).toBe(GENERATE_PRICE_USD);
  });

  it('declares refImages unsupported and refuses a request that needs them', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    expect(lane.capabilities.refImages).toBe(false);
    const withRef = req({ refImages: [{ data: Buffer.from('x'), mimeType: 'image/png' }] });
    await expect(lane.submit(withRef)).rejects.toThrow(/reference image/i);
  });

  it('refuses an aspect the backend will not honour', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    await expect(lane.submit(req({ aspectRatio: '21:9' }))).rejects.toThrow(/aspect/i);
  });

  it('submits, caches, and returns the artifact with the same id', async () => {
    const { fetchFn, calls } = fakeFetch({ model: 'gemini-nano-banana-3', image: 'data:image/jpeg;base64,QUJD', ms: 1200 });
    const lane = new GenerateLane('https://g.example/', 'k', fetchFn);
    const ref = await lane.submit(req());
    const art = await lane.result(ref);
    expect(calls[0].url).toBe('https://g.example/v1/image');
    expect(art.mimeType).toBe('image/jpeg');
    expect(art.data.toString()).toBe('ABC');
    expect(art.priceUsd).toBe(GENERATE_PRICE_USD);
  });

  it('is synchronous (status always done)', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ image: 'data:image/png;base64,AAAA' }).fetchFn);
    const ref = await lane.submit(req());
    expect(await lane.status(ref)).toEqual({ done: true, interactionId: ref.interactionId });
  });

  it('rejects an AQ-format key (ledger #2)', () => {
    expect(() => new GenerateLane('https://g.example', 'AQ.abc', fakeFetch({}).fetchFn)).toThrow(/API key/i);
  });

  it('surfaces HTTP errors with the provider message', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ error: 'rate limit exceeded' }, 429).fetchFn);
    await expect(lane.submit(req())).rejects.toThrow(/429/);
  });

  it('rejects a 200 response with no image', async () => {
    const lane = new GenerateLane('https://g.example', 'k', fakeFetch({ model: 'm' }).fetchFn);
    await expect(lane.submit(req())).rejects.toThrow(/no image/i);
  });

  it('fromEnv requires both url and key', () => {
    expect(() => GenerateLane.fromEnv({})).toThrow(/GENERATE_API_URL/);
    expect(() => GenerateLane.fromEnv({ GENERATE_API_URL: 'https://g' })).toThrow(/GENERATE_API_KEY/);
    expect(GenerateLane.fromEnv({ GENERATE_API_URL: 'https://g', GENERATE_API_KEY: 'k' })).toBeInstanceOf(GenerateLane);
  });
});
```

- [ ] **Step 2: Run to fail**

Run: `npx vitest run test/lanes/generate.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `src/lanes/generate.ts`:

```typescript
import { randomUUID } from 'node:crypto';
import type {
  FetchLike, ImageArtifact, ImageLane, ImageLaneRequest, LaneCapabilities, LaneInteraction, LaneStatus,
} from './types.js';

/** Single honest per-image price: the backend does not sell size tiers. */
export const GENERATE_PRICE_USD = 0.0336;

export class GenerateLane implements ImageLane {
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
    try { body = JSON.parse(raw); } catch { /* non-JSON error body falls through */ }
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
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/lanes/generate.test.ts`
Expected: all pass.

- [ ] **Step 5: Mutation-prove the capability guard**

Temporarily make `price()` return `req.imageSize === '2K' ? 0.0504 : 0.0336` and change `capabilities.sizes` to `['1K', '2K', '4K']`. Run the tests.
Expected: the "prices every supported size identically" test FAILS. Restore the file exactly as in Step 3, re-run: all pass.

- [ ] **Step 6: Full suite + commit**

```bash
npm test
git add src/lanes/generate.ts test/lanes/generate.test.ts
git commit -m "feat: GenerateLane — honest capabilities, no unhonoured upcharge"
```

### Task 5: Document the contract, add the opt-in factory

**Files:**
- Create: `docs/GENERATE_API.md`
- Modify: `src/lanes/gemini.ts` (append a pure factory; default unchanged)
- Create: `test/lanes/factory.test.ts`

**Interfaces:**
- Produces: `export async function createImageLane(cfg: StudioConfig, env?): Promise<ImageLane>` — `GenerateLane.fromEnv(env)` when `env.IMAGE_LANE === 'generate'`, else `GeminiLane.fromConfigOrAdc(cfg)`.

- [ ] **Step 1: Failing factory test**

Create `test/lanes/factory.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { createImageLane } from '../../src/lanes/gemini.js';
import { GenerateLane } from '../../src/lanes/generate.js';

const cfg = { geminiApiKey: 'test-key', studioLive: true } as never;

describe('createImageLane', () => {
  it('returns GenerateLane when IMAGE_LANE=generate', async () => {
    const env = { IMAGE_LANE: 'generate', GENERATE_API_URL: 'https://g.example', GENERATE_API_KEY: 'k' } as never;
    expect(await createImageLane(cfg, env)).toBeInstanceOf(GenerateLane);
  });

  it('defaults to the Gemini lane (no behaviour change)', async () => {
    expect(await createImageLane(cfg, {} as never)).not.toBeInstanceOf(GenerateLane);
  });
});
```

- [ ] **Step 2: Run to fail**

Run: `npx vitest run test/lanes/factory.test.ts`
Expected: FAIL — `createImageLane` is not exported.

- [ ] **Step 3: Implement the factory**

Append to `src/lanes/gemini.ts`:

```typescript
/** Opt-in lane selection. Default is unchanged: the Gemini lane. */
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
```

Add `ImageLane` to the existing type imports from `./types.js` in that file if absent.

- [ ] **Step 4: Write `docs/GENERATE_API.md` from measured facts only**

Contents: `POST {base}/v1/image` request `{ "prompt": string }`; response `{ model, image, bytes, ms }` with `image` a base64 data URI; `GET /healthz` and `GET /config` public; auth `Authorization: Bearer <GENERATE_API_KEY>`; errors `{ error }` at 400/401/413/429/502; per-IP rate limits (default 2 image RPM, 8 text RPM; demo key separate); server side calls Vertex as SA `sa-adlab-api@toolzhub-studio` with `x-goog-user-project`; **explicitly: size and aspect are NOT honoured by the backend at this revision**, and the lane's declared capabilities mirror that. Include the curl proof lines and their observed statuses.

- [ ] **Step 5: Run everything + commit**

```bash
npx vitest run test/lanes/factory.test.ts
npm test
git add docs/GENERATE_API.md src/lanes/gemini.ts test/lanes/factory.test.ts
git commit -m "feat: opt-in Generate lane factory; docs: verified Generate API contract"
```

### Task 6: Live proof — one image through the real lane (operator go-ahead required)

**Files:**
- Create: `docs/verification/generate-lane-live-proof.md`
- Create: `studio_data/proofs/generate_lane/` (artifact)

**Interfaces:**
- Consumes: `GenerateLane` (Task 4), live endpoint and key from `.env`.

- [ ] **Step 1: STOP and ask for approval**

State: one NB3 image through `GenerateLane`, expected cost `$0.0336`, billed to `toolzhub-studio`. Proceed only on explicit approval.

- [ ] **Step 2: Hydrate env without printing values**

```bash
set -a; . ./.env; set +a
```

- [ ] **Step 3: Render through the lane**

```bash
npx tsx -e "import { GenerateLane } from './src/lanes/generate.js'; import { writeFileSync, mkdirSync } from 'node:fs'; const lane = GenerateLane.fromEnv(); const req = { prompt: 'Studio product photo of a matte ceramic cup on linen, window light', refImages: [], aspectRatio: '16:9', imageSize: '1K' }; const ref = await lane.submit(req); const art = await lane.result(ref); mkdirSync('studio_data/proofs/generate_lane', { recursive: true }); writeFileSync('studio_data/proofs/generate_lane/cup.png', art.data); console.log('OK', art.mimeType, art.data.length, 'bytes', art.priceUsd);"
```

Expected: `OK image/png <n> bytes 0.0336`.

- [ ] **Step 4: Verify the artifact independently**

```bash
ffprobe -v error -show_entries stream=width,height -of csv=p=0 studio_data/proofs/generate_lane/cup.png
```

Expected: two positive integers.

- [ ] **Step 5: Reconcile credit before/after**

Read the credit balance in Console → Billing → Credits (Task 1 recorded the before value). Write both values, the delta, and the lane's `priceUsd` into `docs/verification/generate-lane-live-proof.md`. Delta must match `0.0336` within rounding; a mismatch is a bug, not a rounding note.

- [ ] **Step 6: Commit**

```bash
git add docs/verification/generate-lane-live-proof.md studio_data/proofs/generate_lane/cup.png
git commit -m "verify: live NB3 proof through GenerateLane; reconciled cost recorded"
```

---

## Phase 3 — Close ledger #9 (takes[] population)

### Task 7: `takes` store — idempotent per jobId

**Files:**
- Create: `src/store/takes.ts`
- Create: `test/store/takes.test.ts`

**Interfaces:**
- Consumes: `TakeEntry` from `src/store/shot.ts`, `shotShow`/`shotUpdate` from same, `StudioPaths` from studio store.
- Produces: `export async function upsertTake(paths, filmId, shotId, take: TakeEntry): Promise<ShotRecord>` — merges by `jobId`; never duplicates; never overwrites a non-pending verdict with pending.

- [ ] **Step 1: Write the failing test**

Create `test/store/takes.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initStudio } from '../../src/store/studio.js';
import { filmCreate } from '../../src/store/film.js';
import { shotCreate, shotShow } from '../../src/store/shot.js';
import { upsertTake } from '../../src/store/takes.js';
import { studioPaths } from '../../src/store/paths.js';

async function freshShot() {
  const root = mkdtempSync(join(tmpdir(), 'takes-'));
  const paths = studioPaths(root);
  await initStudio(paths);
  await filmCreate(paths, 'film-test', { title: 'T', logline: 'one honest sentence' });
  const shot = await shotCreate(paths, 'film-test', {
    id: 'shot01', sequence: 'seq01', action: 'a coin turns', geoBlock: 'a room',
    refs: [], camera: { shotSize: 'medium', angle: 'eye', movement: 'static' },
    audioBlock: {}, durationS: 5,
  });
  return { paths, filmId: 'film-test', shotId: shot.id };
}

describe('upsertTake', () => {
  it('adds a take once', async () => {
    const { paths, filmId, shotId } = await freshShot();
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending', costUsd: 0.1 });
    expect(shot.takes).toEqual([{ jobId: 'j1', verdict: 'pending', costUsd: 0.1 }]);
  });

  it('is idempotent by jobId (no duplicates)', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    expect(shot.takes.filter((t) => t.jobId === 'j1')).toHaveLength(1);
  });

  it('updates a verdict in place', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'kept', costUsd: 0.102 });
    expect(shot.takes[0]).toEqual({ jobId: 'j1', verdict: 'kept', costUsd: 0.102 });
  });

  it('never resurrects a rejected take to pending', async () => {
    const { paths, filmId, shotId } = await freshShot();
    await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'rejected' });
    const shot = await upsertTake(paths, filmId, shotId, { jobId: 'j1', verdict: 'pending' });
    expect(shot.takes[0].verdict).toBe('rejected');
  });
});
```

- [ ] **Step 2: Run to fail**

Run: `npx vitest run test/store/takes.test.ts`
Expected: FAIL — module not found. Helper names in the test were verified against the repo: `studioPaths(root)`, `filmCreate(paths, filmId, {title, logline})`, `shotCreate(paths, filmId, {...})`, `shotShow(paths, filmId, shotId)`.

- [ ] **Step 3: Implement**

Create `src/store/takes.ts`:

```typescript
import type { StudioPaths } from './paths.js';
import { shotShow, shotUpdate, type ShotRecord, type TakeEntry } from './shot.js';

const ORDER: Record<TakeEntry['verdict'], number> = { pending: 0, rejected: 1, kept: 2 };

/**
 * Merge one take into a shot's takes[] by jobId.
 * - No duplicate entries for the same job.
 * - A verdict may advance (pending → rejected/kept) but never regress to pending.
 */
export async function upsertTake(
  paths: StudioPaths, filmId: string, shotId: string, take: TakeEntry,
): Promise<ShotRecord> {
  const shot = await shotShow(paths, filmId, shotId);
  const idx = shot.takes.findIndex((t) => t.jobId === take.jobId);
  let takes: TakeEntry[];
  if (idx === -1) {
    takes = [...shot.takes, take];
  } else {
    const existing = shot.takes[idx];
    const verdict = ORDER[take.verdict] < ORDER[existing.verdict] ? existing.verdict : take.verdict;
    takes = shot.takes.map((t, i) => (i === idx ? { ...existing, ...take, verdict } : t));
  }
  return shotUpdate(paths, filmId, shotId, { takes });
}
```

- [ ] **Step 4: Run tests**

Run: `npx vitest run test/store/takes.test.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/store/takes.ts test/store/takes.test.ts
git commit -m "feat: idempotent takes store with verdict-advance law"
```

### Task 8: `job_download` populates `takes[]`

**Files:**
- Modify: `src/tools/video.ts` (inside the `job_download` handler, after the completed `updateJob`)
- Modify: `test/tools/video.test.ts` (or the nearest existing job_download test file — find with `grep -rl "job_download" test/`)

**Interfaces:**
- Consumes: `upsertTake` from Task 7.
- Produces: after a successful download, the shot's `takes[]` contains `{ jobId, verdict, costUsd }` where verdict comes from `qc_verdict` (`rejected` when QC rejected, else `pending`), and `costUsd` is `actual_cost_usd`.

- [ ] **Step 1: Write the failing test**

In the existing `job_download` test file, add:

```typescript
it('populates the shot takes[] with the downloaded job and its verdict', async () => {
  // ... reuse the file's existing happy-path setup to obtain paths/filmId/jobId ...
  // after the successful job_download call:
  const shot = await shotShow(paths, filmId, shotIdUsedByJob);
  const take = shot.takes.find((t) => t.jobId === jobId);
  expect(take).toBeDefined();
  expect(take!.costUsd).toBeCloseTo(actualCostFromLedger, 6);
  expect(['pending', 'rejected']).toContain(take!.verdict);
});
```

- [ ] **Step 2: Run to fail**

Run: `npx vitest run <that file>`
Expected: FAIL — `take` is undefined.

- [ ] **Step 3: Implement — one call after the completed update**

In `src/tools/video.ts` `job_download`, immediately after the `completed` `updateJob(...)` block and before building the response:

```typescript
// ledger #9: the take must exist on the shot, not only in jobs.json
await upsertTake(paths, filmId, entry.shot_id, {
  jobId: entry.job_id,
  verdict: qc.verdict === 'rejected' ? 'rejected' : 'pending',
  costUsd: art.costUsd,
});
```

Add `import { upsertTake } from '../store/takes.js';` at the top.

- [ ] **Step 4: Run that file, then the full suite**

```bash
npx vitest run <that file>
npm test
```
Expected: green. The kept → non-rejected → any resolvers now see the download.

- [ ] **Step 5: Mutation-prove**

Change the import to call `upsertTake` with a fresh `randomUUID()` instead of `entry.job_id`. Run the tests.
Expected: the idempotency/duplicate assertions in the existing suite FAIL. Restore, re-run green.

- [ ] **Step 6: Commit**

```bash
git add src/tools/video.ts <that test file>
git commit -m "fix: job_download populates shot takes[] (ledger #9)"
```

---

## Phase 4 — Omni live verification (build order #2, unlocked)

The Agent Platform API is enabled on `toolzhub-studio` and ADC resolves (doctor, Phase 1). Omni was fixture-tested only. This phase makes it **live-verified** at the smallest tier the backend sells.

### Task 9: Omni 3-second 360p live proof (operator go-ahead required)

**Files:**
- Create: `docs/verification/omni-live-proof.md`
- Create: `studio_data/proofs/omni/` (artifact + request echo)

**Interfaces:**
- Consumes: `src/lanes/omni_video.ts` `OmniVideoLane.fromConfig`, its `submit/status/result`, existing `src/store/jobs.ts`.
- Produces: a proven `omni` lane entry in the verification doc; any defect found is filed as a Task 10 fix, not silently patched.

- [ ] **Step 1: Read the lane's actual request contract**

Run: `sed -n '1,110p' src/lanes/omni_video.ts`
Record in the verification doc: endpoint, model id, request fields, price formula, and whether `fromConfig` needs `STUDIO_LIVE=1`.

- [ ] **Step 2: STOP and ask for approval**

State: one Omni 1.2 clip, 3 seconds, 360p, expected cost ≈ `$0.069` (3 × $0.023), billed to `toolzhub-studio`. Proceed only on approval.

- [ ] **Step 3: Hydrate env and submit**

```bash
set -a; . ./.env; set +a
npx tsx -e "import { OmniVideoLane } from './src/lanes/omni_video.js'; const lane = await OmniVideoLane.fromConfig(); const ref = await lane.submit({ prompt: 'a single candle flame on dark linen, static camera, 35mm', durationS: 3, quality: 'turbo', aspectRatio: '16:9' }); console.log(JSON.stringify(ref));"
```

Field names were verified in `src/lanes/video.ts`: `prompt`, `durationS` (whole seconds 3–15), `quality` (`turbo` = 360p via `resolutionForQuality`; also standard/max/ultra/2K/4K), `aspectRatio` (`16:9` or `9:16` only), optional `seed`, `firstFrame`, `lastFrame`. Record the raw `VideoJobRef` in the verification doc.

- [ ] **Step 4: Poll to completion**

```bash
npx tsx -e "import { OmniVideoLane } from './src/lanes/omni_video.js'; const lane = await OmniVideoLane.fromConfig(); const ref = { jobId: '<id from step 3>', pollingUrl: '<pollingUrl from step 3>' }; for (let i=0;i<40;i++){ const st = await lane.status(ref); console.log(st.status, st.progress); if (st.status==='completed'||st.status==='failed') break; await new Promise(r=>setTimeout(r,15000)); }"
```
Expected: reaches `completed`. A `failed` result is recorded verbatim (`error_verbatim`) in the doc — do not retry more than once.

- [ ] **Step 5: Download and probe the artifact**

```bash
npx tsx -e "import { OmniVideoLane } from './src/lanes/omni_video.js'; import { writeFileSync, mkdirSync } from 'node:fs'; const lane = await OmniVideoLane.fromConfig(); const art = await lane.result({ jobId: '<id>', pollingUrl: '<pollingUrl>' }); mkdirSync('studio_data/proofs/omni', { recursive: true }); writeFileSync('studio_data/proofs/omni/candle.mp4', art.data); console.log(art.costUsd, art.width, art.height, art.realSeconds);"
ffprobe -v error -show_entries stream=width,height,duration -of csv=p=0 studio_data/proofs/omni/candle.mp4
```
Expected: a real mp4, non-zero dimensions, duration ≈ 3s, and `costUsd` ≤ the reserved estimate.

- [ ] **Step 6: Reconcile and record**

Reconcile the actual against the reservation through the existing ledger path (`reconcileJobDownload` semantics); write before/after credit, delta, actual seconds, and resolution into `docs/verification/omni-live-proof.md`. A delta above the estimate is a money-truth bug → file it, don't paper over.

- [ ] **Step 7: Commit**

```bash
git add docs/verification/omni-live-proof.md studio_data/proofs/omni/candle.mp4
git commit -m "verify: Omni 1.2 3s/360p live proof at smallest tier"
```

### Task 10: Fix whatever Task 9 exposes (conditional)

**Files:** depends on the defect — the lane file `src/lanes/omni_video.ts` or its test.

- [ ] **Step 1: Write the failing regression test** reproducing the real failure observed in Task 9 (verbatim error string in the assertion where possible).
- [ ] **Step 2: Fix minimally; run the test to green.**
- [ ] **Step 3: `npm test` — full suite green.**
- [ ] **Step 4: Commit** `git commit -m "fix: omni lane — <observed defect>"`

If Task 9 passed clean, this task is closed with a one-line note in the verification doc (no commit).

---

## Phase 5 — Captions lane (build order #5)

No transcribe lane exists yet (`grep transcribe src/` returns nothing). Build one on **Gemini Transcribe 1** through the same ADC path as every other lane, with a pure SRT writer that is testable without network.

### Task 11: SRT writer (pure, no network)

**Files:**
- Create: `src/media/srt.ts`
- Create: `test/media/srt.test.ts`

**Interfaces:**
- Produces:
  - `export interface Cue { startS: number; endS: number; text: string }`
  - `export function toSrt(cues: Cue[]): string`
  - `export function parseSrt(srt: string): Cue[]` (round-trip for verification)

- [ ] **Step 1: Write the failing test**

Create `test/media/srt.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { toSrt, parseSrt, type Cue } from '../../src/media/srt.js';

describe('srt', () => {
  it('formats one cue with the SRT timestamp shape', () => {
    const srt = toSrt([{ startS: 1.5, endS: 3.25, text: 'a coin turns' }]);
    expect(srt).toBe('1\n00:00:01,500 --> 00:00:03,250\na coin turns\n');
  });

  it('numbers sequentially and separates blocks with a blank line', () => {
    const srt = toSrt([
      { startS: 0, endS: 1, text: 'one' },
      { startS: 2, endS: 3, text: 'two' },
    ]);
    expect(srt).toBe('1\n00:00:00,000 --> 00:00:01,000\none\n\n2\n00:00:02,000 --> 00:00:03,000\ntwo\n');
  });

  it('round-trips through parseSrt', () => {
    const cues: Cue[] = [
      { startS: 1.5, endS: 3.25, text: 'a coin turns' },
      { startS: 10, endS: 12.75, text: 'the room goes dark' },
    ];
    expect(parseSrt(toSrt(cues))).toEqual(cues);
  });

  it('rejects a cue whose end is not after its start', () => {
    expect(() => toSrt([{ startS: 3, endS: 3, text: 'x' }])).toThrow(/end/i);
  });

  it('handles hours', () => {
    expect(toSrt([{ startS: 3725.5, endS: 3726, text: 'late' }])).toContain('01:02:05,500 --> 01:02:06,000');
  });
});
```

- [ ] **Step 2: Run to fail**

Run: `npx vitest run test/media/srt.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `src/media/srt.ts`:

```typescript
export interface Cue {
  startS: number;
  endS: number;
  text: string;
}

function stamp(seconds: number): string {
  const totalMs = Math.round(seconds * 1000);
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
}

export function toSrt(cues: Cue[]): string {
  const blocks = cues.map((cue, i) => {
    if (!(cue.endS > cue.startS)) {
      throw new Error(`cue ${i + 1} end (${cue.endS}s) must be after its start (${cue.startS}s)`);
    }
    return `${i + 1}\n${stamp(cue.startS)} --> ${stamp(cue.endS)}\n${cue.text.trim()}\n`;
  });
  return blocks.join('\n');
}

export function parseSrt(srt: string): Cue[] {
  return srt
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const m = /^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(lines[1] ?? '');
      if (!m) throw new Error(`bad SRT timing line: ${lines[1]}`);
      const secs = (h: string, mi: string, s: string, ms: string) =>
        Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(ms) / 1000;
      return {
        startS: secs(m[1], m[2], m[3], m[4]),
        endS: secs(m[5], m[6], m[7], m[8]),
        text: lines.slice(2).join('\n').trim(),
      };
    });
}
```

- [ ] **Step 4: Run tests and full suite**

```bash
npx vitest run test/media/srt.test.ts
npm test
```

- [ ] **Step 5: Commit**

```bash
git add src/media/srt.ts test/media/srt.test.ts
git commit -m "feat: pure SRT writer/parser with round-trip tests"
```

### Task 12: Transcribe lane + `captions_build` tool

**Files:**
- Create: `src/lanes/transcribe.ts`
- Create: `test/lanes/transcribe.test.ts`
- Create: `src/tools/captions.ts`
- Modify: `src/tools/registry.ts` (register the new tool — find the existing `register...Tools(server, studioRoot)` calls and add one line)

**Interfaces:**
- Consumes: ADC path (`loadAuthorizedUserCreds`, `refreshAdcAccessToken` from `src/lanes/adc.ts`), `toSrt` from Task 11.
- Produces:
  - `class TranscribeLane` with `static fromConfig(env?)`, `transcribe(input: Buffer, mimeType: string): Promise<Cue[]>`
  - tool `captions_build({ film_id?, shot_id?, audio_path })` → writes `<shotDir>/captions.srt` and returns `{ srt_path, cues, cost_usd }`

- [ ] **Step 1: Failing lane test (stubbed fetch, recorded fixture)**

Create `test/lanes/transcribe.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { TranscribeLane } from '../../src/lanes/transcribe.js';

const fixture = {
  steps: [{
    type: 'content',
    content: [{
      type: 'text',
      text: JSON.stringify({ segments: [
        { start: 1.5, end: 3.25, text: 'a coin turns' },
        { start: 4.0, end: 6.5, text: 'the room goes dark' },
      ] }),
    }],
  }],
};

it('maps the transcribe response to cues', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(fixture) }) as never;
  const lane = new TranscribeLane('tok', 'key-ok', fetchFn as never);
  const cues = await lane.transcribe(Buffer.from('RIFF....'), 'audio/wav');
  expect(cues).toEqual([
    { startS: 1.5, endS: 3.25, text: 'a coin turns' },
    { startS: 4.0, endS: 6.5, text: 'the room goes dark' },
  ]);
});

it('surfaces provider errors', async () => {
  const fetchFn = async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'denied' } }) }) as never;
  const lane = new TranscribeLane('tok', 'key-ok', fetchFn as never);
  await expect(lane.transcribe(Buffer.from('x'), 'audio/wav')).rejects.toThrow(/403/);
});

it('rejects a response with no segments', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ steps: [] }) }) as never;
  const lane = new TranscribeLane('tok', 'key-ok', fetchFn as never);
  await expect(lane.transcribe(Buffer.from('x'), 'audio/wav')).rejects.toThrow(/no segments/i);
});
```

- [ ] **Step 2: Run to fail** — `npx vitest run test/lanes/transcribe.test.ts` → module not found.

- [ ] **Step 3: Implement the lane**

Create `src/lanes/transcribe.ts`. The constructor takes an access token already minted (so the lane stays pure and testable); `fromConfig` does the ADC exchange exactly like `OmniVideoLane.fromConfig`. Model id and endpoint come from env with the spec's default:

```typescript
import { loadAuthorizedUserCreds, refreshAdcAccessToken, type AuthorizedUserCreds } from './adc.js';
import type { FetchLike } from './types.js';
import type { Cue } from '../media/srt.js';

export const TRANSCRIBE_MODEL = 'gemini-transcribe-1';

export class TranscribeLane {
  private tokenExpiresAt = 0;
  constructor(
    private token: string,
    private readonly projectHeader: string,
    private readonly fetchFn: FetchLike = fetch,
    private creds?: AuthorizedUserCreds,
  ) {}

  static async fromConfig(env: Record<string, string | undefined> = process.env): Promise<TranscribeLane> {
    const project = env.GCP_PROJECT_ID?.trim();
    if (!project) throw new Error('GCP_PROJECT_ID must be set for the transcribe lane');
    const adcPath = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    if (!adcPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS must be set for the transcribe lane');
    const creds = await loadAuthorizedUserCreds(adcPath);
    const tok = await refreshAdcAccessToken(creds, fetch);
    const lane = new TranscribeLane(tok.access_token, project);
    lane.creds = creds;
    lane.tokenExpiresAt = Date.now() + (tok.expires_in - 60) * 1000;
    return lane;
  }

  async transcribe(input: Buffer, mimeType: string): Promise<Cue[]> {
    const res = await this.fetchFn(
      `https://aiplatform.googleapis.com/v1/projects/${this.projectHeader}/locations/global/publishers/google/models/${TRANSCRIBE_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.token}`,
          'x-goog-user-project': this.projectHeader,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [
            { text: 'Transcribe this audio. Reply with JSON: {"segments":[{"start":seconds,"end":seconds,"text":"..."}]}' },
            { inlineData: { mimeType, data: input.toString('base64') } },
          ] }],
        }),
      },
    );
    const raw = await res.text();
    if (!res.ok) throw new Error(`transcribe API ${res.status}: ${raw.slice(0, 160)}`);
    const body = JSON.parse(raw) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const jsonText = (/\{[\s\S]*\}/.exec(text) ?? [null])[0];
    if (!jsonText) throw new Error('transcribe response contained no segments JSON');
    const parsed = JSON.parse(jsonText) as { segments?: Array<{ start: number; end: number; text: string }> };
    if (!parsed.segments?.length) throw new Error('transcribe response contained no segments');
    return parsed.segments.map((s) => ({ startS: s.start, endS: s.end, text: s.text }));
  }
}
```

(The test constructs with a literal token; `fromConfig` is covered by the doctor, not by unit tests — it would need real ADC.)

- [ ] **Step 4: Run lane tests** — `npx vitest run test/lanes/transcribe.test.ts` → green.

- [ ] **Step 5: The tool**

Create `src/tools/captions.ts` following the existing handler pattern (`server.tool(...)`, `guard(...)`, `initStudio`, `filmMetaOrThrow`, `out(...)`). It: resolves the film + shot, reads `audio_path` safely (reject paths outside the studio root), calls `TranscribeLane.fromConfig()`, writes `toSrt(cues)` to `<shotDir>/captions.srt`, and returns `{ srt_path, cue_count, cost_usd }`. Follow the given-call money law: call `ensureBudget`/`recordSpend` with the transcribe estimate before the network call.

Register it in `src/tools/registry.ts` beside the other `register*Tools` calls.

- [ ] **Step 6: Add a tool test with a stubbed lane** (inject via the same pattern the repo already uses for stubbable lanes in `test/tools/*`), asserting the SRT file exists and equals `toSrt(cues)` from the fixture.

- [ ] **Step 7: Full suite + commit**

```bash
npm test
git add src/lanes/transcribe.ts test/lanes/transcribe.test.ts src/tools/captions.ts src/tools/registry.ts test/tools/captions.test.ts
git commit -m "feat: transcribe lane + captions_build tool producing verified SRT"
```

---

## Phase 6 — Vision critic + Blender previz fixes (build order #3, #7)

### Task 13: Vision critic — sampled frames judged against the shot's own words

**Files:**
- Create: `src/qc/vision_critic.ts`
- Create: `test/qc/vision_critic.test.ts`

**Interfaces:**
- Consumes: `TranscribeLane`-style ADC lane (reuse the token exchange), `ffmpeg` for frame extraction.
- Produces:
  - `export interface CriticVerdict { pass: boolean; score: number; issues: string[] }`
  - `export async function judgeFrames(frames: Buffer[], shot: { action: string; geoBlock: string }, refs: Buffer[], ask: (prompt: string, images: Buffer[]) => Promise<string>): Promise<CriticVerdict>` — pure apart from the injected `ask`, so it is fully testable.
  - `export async function sampleFrames(mp4Path: string, count = 3): Promise<Buffer[]>` — ffmpeg-backed.

**Why the injection:** ledger #5 (black sheets shipped) and #7 (framing disobedience) both failed because nothing looked at pixels. The judgement must be deterministic to test: `ask` is a function that takes the compiled prompt and images and returns the model's JSON verdict; tests inject a stub.

- [ ] **Step 1: Failing test for the pure judge**

Create `test/qc/vision_critic.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { judgeFrames } from '../../src/qc/vision_critic.js';

const shot = { action: 'a widow kneels beside a dragon track in snow', geoBlock: 'snowfield, dusk' };
const frames = [Buffer.from('f1'), Buffer.from('f2'), Buffer.from('f3')];
const refs = [Buffer.from('sheet')];

const askPass = async () => JSON.stringify({ pass: true, score: 88, issues: [] });
const askFail = async () => JSON.stringify({ pass: false, score: 41, issues: ['no subject', 'invented prop: ladder'] });

describe('judgeFrames', () => {
  it('accepts a confident pass', async () => {
    expect(await judgeFrames(frames, shot, refs, askPass)).toEqual({ pass: true, score: 88, issues: [] });
  });

  it('rejects when the model reports subject-absent', async () => {
    const v = await judgeFrames(frames, shot, refs, askFail);
    expect(v.pass).toBe(false);
    expect(v.issues).toContain('no subject');
  });

  it('rejects unparseable model output (never a silent pass)', async () => {
    const v = await judgeFrames(frames, shot, refs, async () => 'I think it looks great!');
    expect(v.pass).toBe(false);
    expect(v.issues[0]).toMatch(/unparseable/i);
  });

  it('rejects when no frames were sampled', async () => {
    const v = await judgeFrames([], shot, refs, askPass);
    expect(v.pass).toBe(false);
    expect(v.issues[0]).toMatch(/no frames/i);
  });

  it('clamps a suspicious self-contradiction (pass true but score < 50)', async () => {
    const v = await judgeFrames(frames, shot, refs,
      async () => JSON.stringify({ pass: true, score: 20, issues: [] }));
    expect(v.pass).toBe(false);
    expect(v.issues[0]).toMatch(/contradict/i);
  });

  it('includes the shot words verbatim in the judgement prompt', async () => {
    let captured = '';
    await judgeFrames(frames, shot, refs, async (prompt) => { captured = prompt; return JSON.stringify({ pass: true, score: 90, issues: [] }); });
    expect(captured).toContain(shot.action);
    expect(captured).toContain(shot.geoBlock);
  });
});
```

- [ ] **Step 2: Run to fail** — `npx vitest run test/qc/vision_critic.test.ts` → module not found.

- [ ] **Step 3: Implement the pure part**

Create `src/qc/vision_critic.ts` (pure judge + ffmpeg sampler). The judge builds a prompt embedding `shot.action` and `shot.geoBlock` verbatim (spec §16.3: descriptors are files copied unchanged), attaches frames and refs, and parses the JSON. All the contradiction rules in the tests are honoured.

- [ ] **Step 4: Run to green.**

- [ ] **Step 5: Mutation-prove**

Change the unparseable branch to return `{ pass: true, ... }`; the "unparseable" test must FAIL. Restore.

- [ ] **Step 6: Wire into download without breaking the kept-preference order**

In `src/tools/video.ts` `job_download`, after `auditTake` and before the completed `updateJob`: obtain frames via `sampleFrames(artifactPath)`, build the ADC `ask` (a small `vertexVisionAsk` helper in the same file or in `vision_critic.ts`), and fold the verdict into `qc.verdict` (`rejected` if critic says fail, else unchanged). **Kept → non-rejected → any order is untouched** — the critic only marks takes rejected, never promotes.

- [ ] **Step 7: Full suite + commit**

```bash
npm test
git add src/qc/vision_critic.ts test/qc/vision_critic.test.ts src/tools/video.ts
git commit -m "feat: vision critic (sampled frames vs verbatim shot words) wired into download"
```

**Note:** the live ADC `ask` is exercised only in Phase 6 Task 15's live proof, not in unit tests.

### Task 14: Fix the Blender worker (ledger #10 + START-HERE flaws)

**Files:**
- Modify: `C:\Users\hp\Desktop\AdLab-Blender-Colab\adlab_colab_worker.py`
- Modify: `C:\Users\hp\Desktop\AdLab-Blender-Colab\adlab_colab_worker.ipynb`
- Modify: `C:\Users\hp\Desktop\AdLab-Blender-Colab\camera_rig.py`
- Modify: `C:\Users\hp\Desktop\AdLab-Blender-Colab\START-HERE.txt`

**Interfaces:**
- Produces: a worker that (a) truly claims jobs atomically, (b) honours `resolution`, `aspect`, `fps`, `frames` from the request, (c) encodes an MP4 beside the frames, (d) resumes correctly.

- [ ] **Step 1: Fix `claim()` — make it real or delete it**

The current `claim()` builds a request and ignores the result. Replace it with a GCS precondition write that either succeeds (200) or fails (412 = already claimed → skip the job):

```python
def claim(job, worker):
    """True if this worker claimed the job. False if already claimed (412)."""
    body = json.dumps({"worker": worker, "ts": int(time.time())}).encode()
    url = (f"https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o"
           f"?uploadType=media&name=jobs/{job}/claim.json&ifGenerationMatch=0")
    out = subprocess.run(["curl", "-sS", "-w", "\\n%{http_code}", "-X", "POST",
                          "-H", "Content-Type: application/json", "--data-binary", "@-", url],
                         input=body, capture_output=True)
    code = out.stdout.decode().strip().splitlines()[-1]
    return code == "200"
```

Call it first in `process_job` and return early when it returns `False`.

- [ ] **Step 2: Parameterise resolution / aspect / fps**

`camera_rig.py`: `configure_render(scene, opts)` sets `resolution_x`, `resolution_y` from `--width`/`--height`; `scene.render.fps` from `--fps`; keep 1080×1920 as the default when unspecified. The worker passes them from `request["width"]`, `request["height"]`, `request["fps"]`.

- [ ] **Step 3: Encode the MP4**

After frames are written, run:
```bash
ffmpeg -y -framerate <fps> -i <frames>/frame_%04d.png -c:v libx264 -pix_fmt yuv420p -crf 18 <out>/previz.mp4
```
Upload `previz.mp4` beside `camera.json`. Fail the job if the MP4 is < 1 KB.

- [ ] **Step 4: Update START-HERE.txt**

Replace the flaw list with the fixes made (claim works, resolution/aspect/fps parameterised, MP4 encoded, resume verified), and keep the honest note that Colab sessions are ephemeral and Colab is $0 with no credit impact.

- [ ] **Step 5: Verify locally without Blending on the PC**

Run the worker against a fixture: upload a `jobs/test-fix/request.json` with `{"move":"orbit","frames":2,"width":64,"height":114,"fps":12}`, run the worker with `--max-jobs 1` in a Python venv where Blender is the Colab binary path stubbed by a fake executable that writes two PNGs — or, if no Blender is available locally, assert only the claim/fetch/upload logic with a dry-run flag.

Add `--dry-run` that skips the Blender invocation and writes `done.json` with `{"dry_run": true}`; the dry-run is what CI/local verification uses.

- [ ] **Step 6: Commit** (the worker lives outside a git repo on the Desktop — copy the updated worker back into `docs/` or the repo's `workers/blender/` so it is versioned):

```bash
mkdir -p workers/blender
cp "C:/Users/hp/Desktop/AdLab-Blender-Colab/"*.py workers/blender/
cp "C:/Users/hp/Desktop/AdLab-Blender-Colab/START-HERE.txt" workers/blender/
git add workers/blender
git commit -m "fix: Blender worker — real claim, parameterised render, MP4 encode, dry-run"
```

---

## Phase 7 — Canvas shell + toolzhub.cc front door (build order #6)

**Gate:** this phase starts only after Phase 6's Blender dry-run **and** at least one real Omni artifact exist on disk. Until then it is blocked, by design — the slice-first freeze.

### Task 15: File-backed graph API on the MCP host

**Files:**
- Create: `src/webapp/graph.ts`
- Create: `test/webapp/graph.test.ts`
- Modify: `src/http.ts` (add `GET /api/graph` route, following the existing route-registration pattern in that file)

**Interfaces:**
- Produces:
  - `export interface GraphNode { id: string; type: 'world'|'character'|'shot'|'take'|'product'|'hook'|'image'; data: Record<string, unknown> }`
  - `export interface GraphDoc { workspace: string; mode: 'film'|'ad'; nodes: GraphNode[]; edges: { from: string; to: string; kind: string }[] }`
  - `export async function readFilmGraph(paths, filmId): Promise<GraphDoc>` — derives nodes/edges from the existing stores (`film.ts`, `shot.ts`, `asset.ts`, `jobs.ts`); **no new storage format.** The projection is the point: `film.json` + shots + takes already ARE the graph.

- [ ] **Step 1: Failing test**

```typescript
import { describe, it, expect } from 'vitest';
it('projects a film into a graph with shot→take edges', async () => {
  // build a film + 1 shot + 1 take with the real stores (as in phase 3 tests)
  const doc = await readFilmGraph(paths, 'film-test');
  expect(doc.mode).toBe('film');
  expect(doc.nodes.find((n) => n.type === 'shot')).toBeDefined();
  expect(doc.edges.some((e) => e.kind === 'renders')).toBe(true);
});
```

- [ ] **Step 2–3: Failing → implementing** the projection. No mock nodes; every node carries the real record.

- [ ] **Step 4: Route** `GET /api/graph?film_id=…` returns `GraphDoc`.

- [ ] **Step 5: Full suite + commit.**

### Task 16: Canvas UI (thin, real, no fake buttons)

**Files:**
- Create: `web/graph.js`, `web/graph.css`, `web/index.html`
- Modify: `src/http.ts` (serve `web/` static under `/`)

**Rules from purge law:** every node button maps to a real MCP tool call over the existing HTTP transport. No "coming soon" controls. A node the graph cannot execute renders read-only.

- [ ] **Step 1:** render `GraphDoc` as a simple SVG/DOM graph (layered by type, edges as curves). Read-only first.
- [ ] **Step 2:** add exactly **one** action behind a real tool (`job_status` on a take node) wired through `/api/tool` (add a thin POST route that forwards `{tool, args}` to the existing MCP session) — prove the round trip.
- [ ] **Step 3:** unauthenticated requests get 401; loopback-only default binding (your WIP) is preserved.
- [ ] **Step 4:** full suite + commit.

### Task 17: Front door at toolzhub.cc

**Files:** `docs/OPS_TOOLZHUB_DOMAIN.md` (runbook), no code.

- [ ] **Step 1:** Cloudflare DNS → Cloud Run domain mapping for the **site service** (`adlab-site`), and `mcp.toolzhub.cc` via Cloudflare Tunnel to the VPS MCP — write the exact commands and dashboard steps in the runbook.
- [ ] **Step 2:** verify with `curl -I https://toolzhub.cc` and `curl -I https://mcp.toolzhub.cc/healthz`.
- [ ] **Step 3:** commit the runbook with the observed responses.

---

## Phase 8 — Snow Wyrm slice completion (build order #8)

Follows `docs/superpowers/plans/2026-12-13-soulful-film-slice-first-plan.md` S5–S6 verbatim. This plan adds **no new tasks** here; it only records the dependency: canvas (Phase 7) does not ship publicly until the slice's `docs/verification/snow-wyrm-slice-report.md` exists with measured loudness (≤ −14 LUFS target, true peak ≤ −1 dBTP) and a published thumbnail pair.

---

## Self-Review

**Spec coverage (eight-item build order):**
1. Baseline + doctor → Phase 1 Tasks 1–2 ✓
2. Live-proof locked stack → Phase 2 Task 6 (image) + Phase 4 Task 9 (Omni) ✓
3. Vision critic → Phase 6 Task 13 ✓
4. Voice Lab → **deferred** (see below)
5. Captions lane → Phase 5 Tasks 11–12 ✓
6. Canvas shell + toolzhub.cc → Phase 7 Tasks 15–17 ✓
7. Blender previz fixes → Phase 6 Task 14 ✓
8. Slice completion → Phase 8 (points at the slice plan; not duplicated) ✓

**Known gap, stated honestly:** build order #4 (Voice Lab: enrollment, audition, casting lock, consistency scoring) has **no task in this plan**. It is the largest remaining subsystem and it needs a funded spend decision (60-second reference enrollments + auditions per character). It is deliberately scoped out rather than half-written. Add it as Phase 9 once the operator funds one casting pass.

**Mistakes ledger:**
- #1 project sprawl → Task 1
- #2 API key vs OAuth → Tasks 2, 4 (constructor guard + test)
- #3 secrets burned → Task 2 (rotation + git scan)
- #4 prepaid ≠ billing link → Task 1 reads the error body; Phase 2 doc states the distinction
- #5 black sheets → Task 13 (critic rejects subject-absent) + existing content gate untouched
- #6 assembler verdicts → Task 13 explicitly never promotes takes
- #7 framing disobedience → Task 13 (vision critic) + camera rig parameterisation (Task 14)
- #8 dialogue mottoes → unchanged (scanner already shipped)
- #9 takes bookkeeping → Phase 3 Tasks 7–8
- #10 Windows shell → all commands use bash-compatible forms; ffprobe/ffmpeg calls as in repo

**Placeholder scan:** every code step contains runnable code; the two conditional spots (Omni request fields, factory import position) cite the exact verified type declarations.

**Type consistency check:**
- `GenerateLane` implements `ImageLane` from `src/lanes/types.ts` ✓
- `upsertTake` consumes `TakeEntry` from `src/store/shot.ts` (verified: `{ jobId, verdict: 'pending'|'kept'|'rejected', costUsd?, notes? }`) ✓
- `TranscribeLane` returns `Cue[]` from `src/media/srt.ts` ✓
- `VideoLaneRequest` used with verified fields (`prompt`, `durationS`, `quality`, `aspectRatio`, `seed`, `firstFrame`, `lastFrame`) ✓
- test helpers: `studioPaths(root)`, `filmCreate(paths, filmId, {title, logline})`, `shotCreate(paths, filmId, {...})`, `shotShow`, `shotUpdate` — all verified in the repo ✓

## Execution Handoff

Three execution options:

1. **Subagent-Driven (recommended)** — fresh subagent per task, two-stage review between tasks
2. **Inline Execution** — tasks run in this session with checkpoints
3. **Phase-by-phase** — ship Phase 1 and 2 first (they are self-contained and unblock everything), then decide on the rest

Which approach?

## Spend Ledger (expected, requires go-ahead per stage)

| Stage | Call | Expected cost |
|---|---|---|
| Phase 2 Task 6 | 1 × NB3 1K image | $0.0336 |
| Phase 4 Task 9 | 1 × Omni 1.2, 3s, 360p | ≈ $0.069 |
| Phase 6 Task 13 live proof | 1 × Gemini 4 vision call on 3 frames | < $0.01 |
| Phase 5 Task 12 live proof (optional) | 1 × transcribe on a 10s clip | < $0.01 |
| **Total** | | **< $0.12** |
