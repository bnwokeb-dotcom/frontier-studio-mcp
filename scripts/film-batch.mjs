// scripts/film-batch.mjs — CLI wrapper around the `render_batch` MCP tool.
//
// Drives a bounded-concurrency, resumable batch render against a local or VPS
// Frontier Studio MCP server. Logs progress to stderr; the final JSON summary
// goes to stdout.
//
// Usage:
//   node scripts/film-batch.mjs --film-id <id> [--shots s01,s02]
//        [--lane omni] [--quality standard] [--concurrency 4]
//        [--poll-interval-ms 2000] [--timeout-s 600] [--max-retakes 0]
//        [--retry-failed] [--no-resume] [--submit-only]
//        [--strict-staging] [--allow-unanchored]
//        [--assemble] [--allow-unkept]
//        [--url http://104.105.201.108/mcp] [--token <MCP_HTTP_TOKEN>]
//        [--request-timeout-ms 0] [--allow-partial] [--dry-run] [--help]
//
// Env (never printed):
//   MCP_URL          server base path (default http://104.105.201.108/mcp)
//   MCP_HTTP_TOKEN   bearer token for the token-gated server

import { readFile } from 'node:fs/promises';
import { createMcpClient, resolveMcpEndpoint } from './lib/mcp_client.mjs';

const DEFAULT_URL = 'http://104.105.201.108/mcp';

function log(message) {
  console.error(`[film-batch] ${message}`);
}

function fail(message, code = 2) {
  console.error(`[film-batch] ERROR: ${message}`);
  process.exit(code);
}

function usage() {
  return `Usage: node scripts/film-batch.mjs --film-id <id> [options]

Options:
  --film-id <id>             Film to render (required)
  --shots <a,b,c>            Comma-separated shot ids (default: every shot)
  --shots-file <path>        JSON array of shot ids
  --lane <omni|vertex|vultr> Video lane (default: omni)
  --quality <q>              turbo|standard|max|ultra|2K|4K (default: standard)
  --aspect-ratio <ratio>     16:9|9:16|1:1|21:9|4:3|3:4
  --concurrency <n>          Max jobs in flight, 1-12 (default: 4)
  --poll-interval-ms <n>     Poll cadence (default: 2000)
  --timeout-s <n>            Per-shot timeout in seconds (default: 600)
  --max-retakes <n>          Retake QC-rejected takes, 0-3 (default: 0)
  --retry-failed             Retry shots whose previous job failed
  --no-resume                Ignore completed/in-flight jobs and resubmit
  --submit-only              Submit handles and return without polling (skips dependency wait)
  --strict-staging           Enforce strict keyframe staging
  --allow-unanchored         Skip keyframe anchor requirement
  --assemble                 Run film_assemble after the batch
  --allow-unkept             Pass allow_unkept to film_assemble
  --url <base>               MCP server base (default $MCP_URL or ${DEFAULT_URL})
  --token <token>            Bearer token (default $MCP_HTTP_TOKEN)
  --request-timeout-ms <n>   HTTP timeout for the batch call (0 = none)
  --allow-partial            Exit 0 even when shots failed/rejected/budget hit
  --dry-run                  Print the planned call without touching the network
  --help                     Show this help`;
}

function parseArgs(argv) {
  const opts = {
    filmId: null,
    shots: null,
    shotsFile: null,
    lane: 'omni',
    quality: 'standard',
    aspectRatio: null,
    concurrency: 4,
    pollIntervalMs: 2000,
    timeoutS: 600,
    maxRetakes: 0,
    retryFailed: false,
    resume: true,
    submitOnly: false,
    strictStaging: false,
    allowUnanchored: false,
    assemble: false,
    allowUnkept: false,
    url: process.env.MCP_URL?.trim() || DEFAULT_URL,
    token: process.env.MCP_HTTP_TOKEN?.trim() || '',
    requestTimeoutMs: 0,
    allowPartial: false,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${a} requires a value`);
      return v;
    };
    if (a === '--film-id') opts.filmId = next();
    else if (a === '--shots') opts.shots = next();
    else if (a === '--shots-file') opts.shotsFile = next();
    else if (a === '--lane') opts.lane = next();
    else if (a === '--quality') opts.quality = next();
    else if (a === '--aspect-ratio') opts.aspectRatio = next();
    else if (a === '--concurrency') opts.concurrency = Number(next());
    else if (a === '--poll-interval-ms') opts.pollIntervalMs = Number(next());
    else if (a === '--timeout-s') opts.timeoutS = Number(next());
    else if (a === '--max-retakes') opts.maxRetakes = Number(next());
    else if (a === '--retry-failed') opts.retryFailed = true;
    else if (a === '--no-resume') opts.resume = false;
    else if (a === '--submit-only') opts.submitOnly = true;
    else if (a === '--strict-staging') opts.strictStaging = true;
    else if (a === '--allow-unanchored') opts.allowUnanchored = true;
    else if (a === '--assemble') opts.assemble = true;
    else if (a === '--allow-unkept') opts.allowUnkept = true;
    else if (a === '--url') opts.url = next();
    else if (a === '--token') opts.token = next();
    else if (a === '--request-timeout-ms') opts.requestTimeoutMs = Number(next());
    else if (a === '--allow-partial') opts.allowPartial = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else fail(`unknown argument: ${a}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return;
  }
  if (!opts.filmId) fail('--film-id is required');
  if (!['omni', 'vertex', 'vultr'].includes(opts.lane)) fail(`invalid --lane: ${opts.lane}`);
  if (!['turbo', 'standard', 'max', 'ultra', '2K', '4K'].includes(opts.quality)) fail(`invalid --quality: ${opts.quality}`);
  if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1 || opts.concurrency > 12) {
    fail('--concurrency must be an integer 1-12');
  }
  if (!Number.isFinite(opts.pollIntervalMs) || opts.pollIntervalMs < 50) fail('--poll-interval-ms must be >= 50');
  if (!Number.isFinite(opts.timeoutS) || opts.timeoutS < 5) fail('--timeout-s must be >= 5');
  if (!Number.isInteger(opts.maxRetakes) || opts.maxRetakes < 0 || opts.maxRetakes > 3) {
    fail('--max-retakes must be an integer 0-3');
  }

  let shotIds = null;
  if (opts.shots) {
    shotIds = opts.shots.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (opts.shotsFile) {
    let parsed;
    try {
      parsed = JSON.parse(await readFile(opts.shotsFile, 'utf8'));
    } catch (e) {
      fail(`cannot read --shots-file ${opts.shotsFile}: ${e.message}`);
    }
    if (!Array.isArray(parsed) || parsed.some((s) => typeof s !== 'string')) {
      fail('--shots-file must contain a JSON array of shot id strings');
    }
    shotIds = shotIds ? [...new Set([...shotIds, ...parsed])] : parsed;
  }
  if (shotIds && shotIds.length === 0) fail('shot list is empty');

  const toolArgs = {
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
    ...(shotIds ? { shot_ids: shotIds } : {}),
    ...(opts.aspectRatio ? { aspect_ratio: opts.aspectRatio } : {}),
    ...(opts.strictStaging ? { strict_staging: true } : {}),
    ...(opts.allowUnanchored ? { allow_unanchored: true } : {}),
  };
  const assembleArgs = opts.assemble
    ? { film_id: opts.filmId, apply: true, ...(opts.allowUnkept ? { allow_unkept: true } : {}) }
    : null;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          film_id: opts.filmId,
          mcp_url: opts.url,
          endpoint: resolveMcpEndpoint(opts.url),
          tool: 'render_batch',
          arguments: toolArgs,
          assemble: assembleArgs,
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

  log(`endpoint ${client.endpoint} film ${opts.filmId} lane ${opts.lane} concurrency ${opts.concurrency}`);
  try {
    await client.initialize();
    const batch = await client.callTool('render_batch', toolArgs, {
      meta: { progressToken: 'film-batch' },
    });
    let assembly = null;
    if (assembleArgs && !opts.submitOnly) {
      log('assembling rough cut via film_assemble');
      assembly = await client.callTool('film_assemble', assembleArgs);
    }
    const summary = assembly ? { ...batch, assembly } : batch;
    console.log(JSON.stringify(summary, null, 2));

    const failed = Number(batch?.failed ?? 0);
    const rejected = Number(batch?.rejected ?? 0);
    const budget = batch?.budget_exceeded === true;
    if (!opts.allowPartial && (failed > 0 || rejected > 0 || budget)) {
      process.exitCode = 1;
    }
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((e) => {
  fail(e?.message ?? String(e), 1);
});
