// scripts/film-pipeline.mjs — drives a film from declared structure to delivered link.
//
// Usage:
//   node scripts/film-pipeline.mjs --film-id <id> --title <title> --logline <logline>
//        --deliver-channel <channel-id> [--shots <shots.json>]
//        [--ttl-hours <n>] [--purge-after-hours <n>] [--skip-create] [--dry-run]
//
// Stages:
//   1. film_create   — declare the film (skipped with --skip-create)
//   2. shot_create   — one call per shot row from --shots (a JSON array)
//   3. film_assemble — FFmpeg concatenation + stem mastering → rough_cut.mp4
//   4. film_publish  — upload rough_cut.mp4 to Cloudflare R2
//   5. film_deliver  — link lane: signed expiring URL + purge sidecar
//
// This script does NOT invent creative content. Deriving a film_id, logline or
// shot rows from a premise is the agent's job (that is what the directing
// skills are for); this drives the server once that structure exists.
//
// Shot row shape (minimum the server accepts):
//   { "id": "sh_001", "sequence": "seq_01", "action": "..." }
//
// Env (never printed, key names only):
//   MCP_URL            — default http://127.0.0.1:8090
//   MCP_HTTP_TOKEN     — bearer token for the token-gated server
//   TELEGRAM_CHANNEL_ID — required by film_deliver
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY — required by film_publish

import { readFile } from 'node:fs/promises';
import { deliverLinkLane } from './lib/link_lane.mjs';

function fail(message, code = 2) {
  console.error(`[film-pipeline] ERROR: ${message}`);
  process.exit(code);
}

function log(message) {
  console.error(`[film-pipeline] ${message}`);
}

const args = process.argv.slice(2);
const opts = {
  filmId: null,
  title: null,
  logline: null,
  deliverChannel: null,
  shotsPath: null,
  ttlHours: 24,
  purgeAfterHours: 24,
  skipCreate: false,
  dryRun: false,
};

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--film-id') opts.filmId = args[++i];
  else if (a === '--title') opts.title = args[++i];
  else if (a === '--logline') opts.logline = args[++i];
  else if (a === '--deliver-channel') opts.deliverChannel = args[++i];
  else if (a === '--shots') opts.shotsPath = args[++i];
  else if (a === '--ttl-hours') opts.ttlHours = Number(args[++i]);
  else if (a === '--purge-after-hours') opts.purgeAfterHours = Number(args[++i]);
  else if (a === '--skip-create') opts.skipCreate = true;
  else if (a === '--dry-run') opts.dryRun = true;
  else fail(`unknown argument: ${a}`);
}

if (!opts.filmId) fail('--film-id is required');
if (!opts.skipCreate && !opts.title) fail('--title is required unless --skip-create');
if (!opts.skipCreate && !opts.logline) fail('--logline is required unless --skip-create');
if (!opts.deliverChannel) fail('--deliver-channel is required');
if (!Number.isFinite(opts.ttlHours) || opts.ttlHours < 1) fail('--ttl-hours must be >= 1');
if (!Number.isFinite(opts.purgeAfterHours) || opts.purgeAfterHours < 0) fail('--purge-after-hours must be >= 0');

const MCP_URL = process.env.MCP_URL?.trim() || 'http://127.0.0.1:8090';

/** Calls an MCP tool and returns its parsed payload.
 *  The server wraps results as { content: [{ type: 'text', text }] }, where
 *  text is either raw string output or pretty-printed JSON. */
async function callTool(name, toolArgs) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const token = process.env.MCP_HTTP_TOKEN?.trim();
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await fetch(`${MCP_URL}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: toolArgs },
    }),
  });

  const raw = await res.text();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error(`${name}: unreadable response (HTTP ${res.status})`);
  }
  if (body.error) throw new Error(`${name}: ${JSON.stringify(body.error).slice(0, 300)}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  if (body.result?.isError) {
    const text = body.result.content?.[0]?.text ?? '';
    throw new Error(`${name}: ${String(text).slice(0, 300)}`);
  }

  const text = body.result?.content?.[0]?.text ?? '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function main() {
  const plan = [];
  plan.push(opts.skipCreate ? 'film_create (skipped)' : 'film_create');
  if (opts.shotsPath) plan.push('shot_create ×N');
  plan.push('film_assemble', 'film_publish', 'film_deliver');

  if (opts.dryRun) {
    console.log(JSON.stringify({ mode: 'dry-run', film_id: opts.filmId, mcp_url: MCP_URL, stages: plan }, null, 2));
    return;
  }

  // 1. film_create
  if (!opts.skipCreate) {
    log('stage 1/5: film_create');
    await callTool('film_create', { film_id: opts.filmId, title: opts.title, logline: opts.logline });
    log(`film declared: ${opts.filmId}`);
  } else {
    log('stage 1/5: film_create skipped');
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
    log(`stage 2/5: shot_create ×${rows.length}`);
    for (const row of rows) {
      if (!row.id || !row.sequence) fail(`shot row missing id/sequence: ${JSON.stringify(row).slice(0, 120)}`);
      await callTool('shot_create', { film_id: opts.filmId, ...row });
    }
    log(`${rows.length} shots declared`);
  } else {
    log('stage 2/5: shot_create skipped (no --shots)');
  }

  // 3. film_assemble
  log('stage 3/5: film_assemble');
  const assembled = await callTool('film_assemble', { film_id: opts.filmId, apply: true });
  const roughCutPath = assembled?.output_rough_cut ?? null;
  if (!roughCutPath) fail('film_assemble returned no output_rough_cut');
  log(`rough cut: ${roughCutPath}`);

  // 4. film_publish
  log('stage 4/5: film_publish');
  const published = await callTool('film_publish', { film_id: opts.filmId, target: 'rough_cut' });
  const publicUrl = published?.url ?? published?.public_url ?? null;
  if (!publicUrl) fail('film_publish returned no URL');
  log(`published: ${publicUrl}`);

  // 5. film_deliver — local link lane. film_publish already uploaded the master,
  // so this stage only writes the expiring sidecar + purge marker; there is no
  // film_deliver MCP tool on the server.
  log('stage 5/5: link lane (sidecar + purge marker)');
  const delivered = await deliverLinkLane({
    renderPath: roughCutPath,
    channelId: opts.deliverChannel,
    uploader: async () => ({ url: publicUrl }),
    now: () => Date.now(),
    ttlHours: opts.ttlHours,
    purgeAfterHours: opts.purgeAfterHours,
  });

  console.log(JSON.stringify({
    ok: true,
    film_id: opts.filmId,
    rough_cut_path: roughCutPath,
    public_url: publicUrl,
    delivery: delivered,
  }, null, 2));
}

main().catch((e) => {
  fail(e.message ?? String(e));
});
