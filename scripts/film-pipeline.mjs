// scripts/film-pipeline.mjs — drives a film from declared structure to delivered link.
//
// Usage:
//   node scripts/film-pipeline.mjs --film-id <id> --title <title> --logline <logline>
//        --deliver-channel <channel-id> [--shots <shots.json>]
//        [--budget-usd <n>] [--render] [--lane omni] [--quality standard]
//        [--concurrency 4] [--max-retakes 0] [--retry-failed] [--no-resume]
//        [--allow-unkept] [--skip-publish] [--skip-deliver]
//        [--url http://104.105.201.108/mcp] [--token <MCP_HTTP_TOKEN>]
//        [--ttl-hours <n>] [--purge-after-hours <n>] [--skip-create] [--dry-run]
//
// Stages:
//   1. film_create   — declare the film (skipped with --skip-create)
//   2. shot_create   — one call per shot row from --shots (a JSON array)
//   3. render_batch  — optional (--render): bounded-concurrency resumable render
//   4. film_assemble — FFmpeg concatenation + stem mastering → rough_cut.mp4
//   5. film_publish  — upload rough_cut.mp4 to Cloudflare R2
//   6. film_deliver  — link lane: signed expiring URL + purge sidecar
//
// This script does NOT invent creative content. Deriving a film_id, logline or
// shot rows from a premise is the agent's job (that is what the directing
// skills are for); this drives the server once that structure exists.
//
// Shot row shape (minimum the server accepts):
//   { "id": "sh_001", "sequence": "seq_01", "action": "..." }
// Top-level camelCase keys (geoBlock, durationS, chainFromShotId, audioBlock,
// aspectRatio) are normalized to snake_case before calling shot_create.
//
// Env (never printed, key names only):
//   MCP_URL            — server base path (default http://104.105.201.108/mcp)
//   MCP_HTTP_TOKEN     — bearer token for the token-gated server
//   TELEGRAM_CHANNEL_ID — fallback for --deliver-channel
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY — required by film_publish

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createMcpClient, resolveMcpEndpoint } from './lib/mcp_client.mjs';
import { deliverLinkLane } from './lib/link_lane.mjs';

const DEFAULT_URL = 'http://104.105.201.108/mcp';

function fail(message, code = 2) {
  console.error(`[film-pipeline] ERROR: ${message}`);
  process.exit(code);
}

function log(message) {
  console.error(`[film-pipeline] ${message}`);
}

const SHOT_KEY_MAP = {
  geoBlock: 'geo_block',
  durationS: 'duration_s',
  chainFromShotId: 'chain_from_shot_id',
  audioBlock: 'audio_block',
  aspectRatio: 'aspect_ratio',
  cameraPreset: 'camera_preset',
  keyframeAnchor: 'keyframe_anchor',
  parentShotId: 'parent_shot_id',
};

export function normalizeShotRow(row) {
  const out = { ...row };
  for (const [from, to] of Object.entries(SHOT_KEY_MAP)) {
    if (out[from] !== undefined && out[to] === undefined) {
      out[to] = out[from];
      delete out[from];
    }
  }
  return out;
}

function parseArgs(argv) {
  const opts = {
    filmId: null,
    title: null,
    logline: null,
    deliverChannel: process.env.TELEGRAM_CHANNEL_ID?.trim() || null,
    shotsPath: null,
    ttlHours: 24,
    purgeAfterHours: 24,
    skipCreate: false,
    skipExisting: false,
    dryRun: false,
    budgetUsd: null,
    targetRuntimeMin: null,
    url: process.env.MCP_URL?.trim() || DEFAULT_URL,
    token: process.env.MCP_HTTP_TOKEN?.trim() || '',
    requestTimeoutMs: 0,
    render: false,
    lane: 'omni',
    quality: 'standard',
    concurrency: 4,
    pollIntervalMs: 2000,
    timeoutS: 600,
    maxRetakes: 0,
    retryFailed: false,
    resume: true,
    submitOnly: false,
    strictStaging: false,
    allowUnanchored: false,
    allowUnkept: false,
    skipPublish: false,
    skipDeliver: false,
    publicUrl: null,
    localRenderPath: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${a} requires a value`);
      return v;
    };
    if (a === '--film-id') opts.filmId = next();
    else if (a === '--title') opts.title = next();
    else if (a === '--logline') opts.logline = next();
    else if (a === '--deliver-channel') opts.deliverChannel = next();
    else if (a === '--shots') opts.shotsPath = next();
    else if (a === '--ttl-hours') opts.ttlHours = Number(next());
    else if (a === '--purge-after-hours') opts.purgeAfterHours = Number(next());
    else if (a === '--skip-create') opts.skipCreate = true;
    else if (a === '--skip-existing') opts.skipExisting = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--budget-usd') opts.budgetUsd = Number(next());
    else if (a === '--target-runtime-min') opts.targetRuntimeMin = Number(next());
    else if (a === '--url') opts.url = next();
    else if (a === '--token') opts.token = next();
    else if (a === '--request-timeout-ms') opts.requestTimeoutMs = Number(next());
    else if (a === '--render') opts.render = true;
    else if (a === '--lane') opts.lane = next();
    else if (a === '--quality') opts.quality = next();
    else if (a === '--concurrency') opts.concurrency = Number(next());
    else if (a === '--poll-interval-ms') opts.pollIntervalMs = Number(next());
    else if (a === '--timeout-s') opts.timeoutS = Number(next());
    else if (a === '--max-retakes') opts.maxRetakes = Number(next());
    else if (a === '--retry-failed') opts.retryFailed = true;
    else if (a === '--no-resume') opts.resume = false;
    else if (a === '--submit-only') opts.submitOnly = true;
    else if (a === '--strict-staging') opts.strictStaging = true;
    else if (a === '--allow-unanchored') opts.allowUnanchored = true;
    else if (a === '--allow-unkept') opts.allowUnkept = true;
    else if (a === '--skip-publish') opts.skipPublish = true;
    else if (a === '--skip-deliver') opts.skipDeliver = true;
    else if (a === '--public-url') opts.publicUrl = next();
    else if (a === '--local-render-path') opts.localRenderPath = next();
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/film-pipeline.mjs --film-id <id> --title <t> --logline <l> [--deliver-channel <id>] [--shots <file>] [--budget-usd <n>] [--render] [--lane omni] [--quality standard] [--concurrency 4] [--max-retakes 0] [--retry-failed] [--no-resume] [--allow-unkept] [--skip-publish] [--skip-deliver] [--url <base>] [--token <tok>] [--ttl-hours 24] [--purge-after-hours 24] [--skip-create] [--skip-existing] [--dry-run]',
      );
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return opts;
}

function artifactRelPath(serverPath, filmId) {
  const normalized = String(serverPath ?? '').replace(/\\/g, '/');
  const idx = normalized.indexOf('/films/');
  if (idx >= 0) return normalized.slice(idx + 1);
  return `films/${filmId}/renders/${basename(normalized)}`;
}

async function downloadArtifact({ baseUrl, relPath, token, destPath }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/artifacts/${relPath.replace(/^\/+/, '')}`;
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`artifact download failed (HTTP ${res.status}) from ${url}: ${text.slice(0, 160)}`);
  }
  const data = Buffer.from(await res.arrayBuffer());
  await mkdir(join(destPath, '..'), { recursive: true });
  await writeFile(destPath, data);
  return { url, bytes: data.length };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!opts.filmId) fail('--film-id is required');
  if (!opts.skipCreate && !opts.title) fail('--title is required unless --skip-create');
  if (!opts.skipCreate && !opts.logline) fail('--logline is required unless --skip-create');
  if (!opts.skipDeliver && !opts.skipPublish && !opts.deliverChannel) fail('--deliver-channel is required unless --skip-deliver');
  if (!opts.skipDeliver && opts.skipPublish && !opts.publicUrl) fail('--public-url is required with --skip-publish unless --skip-deliver');
  if (!Number.isFinite(opts.ttlHours) || opts.ttlHours < 1) fail('--ttl-hours must be >= 1');
  if (!Number.isFinite(opts.purgeAfterHours) || opts.purgeAfterHours < 0) fail('--purge-after-hours must be >= 0');
  if (opts.budgetUsd !== null && (!Number.isFinite(opts.budgetUsd) || opts.budgetUsd <= 0)) fail('--budget-usd must be > 0');
  if (!['omni', 'vertex', 'vultr'].includes(opts.lane)) fail(`invalid --lane: ${opts.lane}`);
  if (!['turbo', 'standard', 'max', 'ultra', '2K', '4K'].includes(opts.quality)) fail(`invalid --quality: ${opts.quality}`);

  const renderArgs = opts.render
    ? {
        film_id: opts.filmId,
        lane: opts.lane,
        quality: opts.quality,
        concurrency: opts.concurrency,
        poll_interval_ms: opts.pollIntervalMs,
        timeout_s: opts.timeoutS,
        max_retakes: opts.maxRetakes,
        resume: opts.resume,
        retry_failed: opts.retryFailed,
        submit_only: opts.submitOnly,
        ...(opts.strictStaging ? { strict_staging: true } : {}),
        ...(opts.allowUnanchored ? { allow_unanchored: true } : {}),
      }
    : null;

  const plan = [];
  plan.push(opts.skipCreate ? 'film_create (skipped)' : 'film_create');
  plan.push(opts.shotsPath ? 'shot_create ×N' : 'shot_create (skipped)');
  plan.push(opts.render ? 'render_batch' : 'render_batch (skipped)');
  if (!(opts.render && opts.submitOnly)) {
    plan.push('film_assemble');
    plan.push(opts.skipPublish ? 'film_publish (skipped)' : 'film_publish');
    plan.push(opts.skipDeliver ? 'film_deliver (skipped)' : 'film_deliver');
  }

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          film_id: opts.filmId,
          mcp_url: opts.url,
          endpoint: resolveMcpEndpoint(opts.url),
          stages: plan,
          render: renderArgs,
          assemble: { film_id: opts.filmId, apply: true, ...(opts.allowUnkept ? { allow_unkept: true } : {}) },
          auth: opts.token ? 'bearer' : 'none',
        },
        null,
        2,
      ),
    );
    return;
  }

  const client = createMcpClient({
    url: opts.url,
    token: opts.token,
    requestTimeoutMs: opts.requestTimeoutMs,
    onNotification: (msg) => {
      if (msg?.method === 'notifications/progress' && msg.params) {
        const p = msg.params;
        log(`progress ${p.progress ?? '?'}/${p.total ?? '?'} ${p.message ?? ''}`.trim());
      }
    },
  });
  log(`endpoint ${client.endpoint} film ${opts.filmId}`);

  try {
    await client.initialize();

    // 1. film_create
    if (!opts.skipCreate) {
      log('stage 1/6: film_create');
      await client.callTool('film_create', {
        film_id: opts.filmId,
        title: opts.title,
        logline: opts.logline,
        ...(opts.budgetUsd !== null ? { budget_usd: opts.budgetUsd } : {}),
        ...(opts.targetRuntimeMin !== null ? { target_runtime_min: opts.targetRuntimeMin } : {}),
      });
      log(`film declared: ${opts.filmId}`);
    } else {
      log('stage 1/6: film_create skipped');
    }

    // 2. shot_create
    if (opts.shotsPath) {
      let rows;
      try {
        rows = JSON.parse(await readFile(opts.shotsPath, 'utf8'));
      } catch (e) {
        fail(`cannot read shots file ${opts.shotsPath}: ${e.message}`);
      }
      if (!Array.isArray(rows) || rows.length === 0) fail('shots file must be a non-empty JSON array');
      log(`stage 2/6: shot_create ×${rows.length}`);
      let created = 0;
      let skipped = 0;
      for (const rawRow of rows) {
        const row = normalizeShotRow(rawRow);
        if (!row.id || !row.sequence) fail(`shot row missing id/sequence: ${JSON.stringify(rawRow).slice(0, 120)}`);
        try {
          await client.callTool('shot_create', { film_id: opts.filmId, ...row });
          created += 1;
        } catch (e) {
          if (opts.skipExisting && /already exists/i.test(e?.message ?? '')) {
            skipped += 1;
            log(`shot ${row.id} already exists — skipped`);
          } else {
            throw e;
          }
        }
      }
      log(`${created} shots declared${skipped ? `, ${skipped} skipped` : ''}`);
    } else {
      log('stage 2/6: shot_create skipped (no --shots)');
    }

    // 3. render_batch (optional)
    let batch = null;
    if (opts.render) {
      log('stage 3/6: render_batch');
      batch = await client.callTool('render_batch', renderArgs, { meta: { progressToken: 'film-pipeline' } });
      log(
        `batch: completed ${batch?.completed ?? 0}/${batch?.total ?? 0} failed ${batch?.failed ?? 0} rejected ${batch?.rejected ?? 0} skipped ${batch?.skipped ?? 0} cost $${batch?.total_cost_usd ?? 0}`,
      );
      if (opts.submitOnly) {
        console.log(JSON.stringify({ ok: true, film_id: opts.filmId, batch, submit_only: true }, null, 2));
        return;
      }
    } else {
      log('stage 3/6: render_batch skipped (pass --render)');
    }

    // 4. film_assemble
    log('stage 4/6: film_assemble');
    const assembled = await client.callTool('film_assemble', {
      film_id: opts.filmId,
      apply: true,
      ...(opts.allowUnkept ? { allow_unkept: true } : {}),
    });
    const roughCutPath = assembled?.output_rough_cut ?? null;
    if (!roughCutPath) fail('film_assemble returned no output_rough_cut');
    log(`rough cut: ${roughCutPath}`);

    // 5. film_publish
    let published = null;
    let publicUrl = opts.publicUrl;
    if (!opts.skipPublish) {
      log('stage 5/6: film_publish');
      published = await client.callTool('film_publish', { film_id: opts.filmId, target: 'rough_cut' });
      publicUrl = published?.public_url ?? published?.url ?? publicUrl;
      if (!publicUrl) fail('film_publish returned no URL');
      log(`published: ${publicUrl}`);
    } else {
      log('stage 5/6: film_publish skipped');
    }

    // 6. film_deliver — local link lane. film_publish already uploaded the master,
    // so this stage only writes the expiring sidecar + purge marker; there is no
    // film_deliver MCP tool on the server. When the rough cut lives on the VPS,
    // fetch it through /artifacts/* first so the sidecar has a local file.
    let delivered = null;
    if (!opts.skipDeliver) {
      log('stage 6/6: link lane (sidecar + purge marker)');
      let localRenderPath = opts.localRenderPath;
      if (!localRenderPath && existsSync(roughCutPath)) localRenderPath = roughCutPath;
      if (!localRenderPath) {
        const relPath = artifactRelPath(roughCutPath, opts.filmId);
        const dest = join(tmpdir(), 'frontier-deliver', opts.filmId, basename(roughCutPath));
        log(`downloading rough cut from server artifacts (${relPath})`);
        const dl = await downloadArtifact({ baseUrl: opts.url, relPath, token: opts.token, destPath: dest });
        log(`downloaded ${dl.bytes} bytes → ${dest}`);
        localRenderPath = dest;
      }
      delivered = await deliverLinkLane({
        renderPath: localRenderPath,
        channelId: opts.deliverChannel,
        uploader: async () => ({ url: publicUrl }),
        now: () => Date.now(),
        ttlHours: opts.ttlHours,
        purgeAfterHours: opts.purgeAfterHours,
      });
    } else {
      log('stage 6/6: link lane skipped');
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          film_id: opts.filmId,
          rough_cut_path: roughCutPath,
          public_url: publicUrl,
          ...(batch ? { batch } : {}),
          ...(assembled ? { assembly: assembled } : {}),
          ...(published ? { published } : {}),
          ...(delivered ? { delivery: delivered } : {}),
        },
        null,
        2,
      ),
    );
  } finally {
    await client.close().catch(() => {});
  }
}

const isMain = process.argv[1] && /film-pipeline\.mjs$/i.test(process.argv[1].replace(/\\/g, '/'));
if (isMain) {
  main().catch((e) => {
    fail(e?.message ?? String(e), 1);
  });
}
