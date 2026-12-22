// scripts/film-pipeline.mjs — end-to-end frontier film pipeline.
//
// Usage:
//   node scripts/film-pipeline.mjs --premise <premise text> [--film-id <id>]
//        [--deliver-channel <channel-id>] [--ttl-hours <n>] [--purge-after-hours <n>]
//
// Stages:
//   1. film_create — declare the film under STUDIO_ROOT
//   2. shot_create — break premise into shots (story architect + cinematographer)
//   3. film_assemble — FFmpeg concatenation + stem mastering → rough_cut.mp4
//   4. film_publish — upload rough_cut.mp4 to Cloudflare R2, return public URL
//   5. film_deliver — link lane: signed expiring URL + purge sidecar (unlimited size)
//
// Env (never printed, key names only):
//   TELEGRAM_CHANNEL_ID — required if --deliver-channel is given
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY — required for publish

import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(fileURLToPath(import.meta.url)) + '/..';

function fail(message, code = 2) {
  console.error(`[film-pipeline] ERROR: ${message}`);
  process.exit(code);
}

function log(message) {
  console.error(`[film-pipeline] ${message}`);
}

const args = process.argv.slice(2);
let premise = null;
let filmId = null;
let deliverChannel = null;
let ttlHours = 24;
let purgeAfterHours = 24;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--premise') premise = args[++i];
  else if (a === '--film-id') filmId = args[++i];
  else if (a === '--deliver-channel') deliverChannel = args[++i];
  else if (a === '--ttl-hours') ttlHours = Number(args[++i]);
  else if (a === '--purge-after-hours') purgeAfterHours = Number(args[++i]);
}

if (!premise) fail('--premise is required');
if (!deliverChannel) fail('--deliver-channel is required');
if (!Number.isFinite(ttlHours) || ttlHours < 1) fail('--ttl-hours must be >= 1');
if (!Number.isFinite(purgeAfterHours) || purgeAfterHours < 0) fail('--purge-after-hours must be >= 0');

async function main() {
  log(`stage 1/5: film_create for premise`);
  const createRes = await fetch(`${process.env.MCP_URL ?? 'http://127.0.0.1:8090'}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'film_create', arguments: { title: premise.slice(0, 60), premise } },
    }),
  });
  const createJson = await createRes.json().catch(() => ({}));
  if (createJson.error) fail(`film_create failed: ${JSON.stringify(createJson.error).slice(0, 200)}`);
  filmId = filmId ?? (createJson.result?.film_id ?? null);
  if (!filmId) fail('film_create returned no film_id');
  log(`film created: ${filmId}`);

  log(`stage 2/5: shot_create — break premise into shots`);
  const shotRes = await fetch(`${process.env.MCP_URL ?? 'http://127.0.0.1:8090'}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'shot_create', arguments: { film_id: filmId, premise } },
    }),
  });
  const shotJson = await shotRes.json().catch(() => ({}));
  if (shotJson.error) fail(`shot_create failed: ${JSON.stringify(shotJson.error).slice(0, 200)}`);
  log('shots created');

  log(`stage 3/5: film_assemble — FFmpeg concatenation + stem mastering`);
  const assembleRes = await fetch(`${process.env.MCP_URL ?? 'http://127.0.0.1:8090'}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'film_assemble', arguments: { film_id: filmId, apply: true } },
    }),
  });
  const assembleJson = await assembleRes.json().catch(() => ({}));
  if (assembleJson.error) fail(`film_assemble failed: ${JSON.stringify(assembleJson.error).slice(0, 200)}`);
  const roughCutPath = assembleJson.result?.output_rough_cut ?? null;
  if (!roughCutPath) fail('film_assemble returned no rough_cut path');
  log(`rough cut: ${roughCutPath}`);

  log(`stage 4/5: film_publish — upload rough_cut.mp4 to Cloudflare R2`);
  const publishRes = await fetch(`${process.env.MCP_URL ?? 'http://127.0.0.1:8090'}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'film_publish', arguments: { film_id, target: 'rough_cut' } },
    }),
  });
  const publishJson = await publishRes.json().catch(() => ({}));
  if (publishJson.error) fail(`film_publish failed: ${JSON.stringify(publishJson.error).slice(0, 200)}`);
  const publicUrl = publishJson.result?.url ?? publishJson.result?.publicUrl ?? null;
  if (!publicUrl) fail('film_publish returned no public URL');
  log(`published: ${publicUrl}`);

  log(`stage 5/5: film_deliver — link lane signed URL + purge sidecar`);
  const deliverRes = await fetch(`${process.env.MCP_URL ?? 'http://127.0.0.1:8090'}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'film_deliver',
        arguments: {
          lane: 'link',
          render_path: roughCutPath,
          channel_id: deliverChannel,
          ttl_hours: ttlHours,
          purge_after_hours: purgeAfterHours,
        },
      },
    }),
  });
  const deliverJson = await deliverRes.json().catch(() => ({}));
  if (deliverJson.error) fail(`film_deliver failed: ${JSON.stringify(deliverJson.error).slice(0, 200)}`);

  log(`delivery complete — ${deliverJson.result?.url ?? deliverJson.result?.url ?? ''}`);

  console.log(JSON.stringify({
    ok: true,
    film_id: filmId,
    rough_cut_path: roughCutPath,
    public_url: publicUrl,
    delivery: deliverJson.result ?? null,
  }, null, 2));
}

main().catch((e) => {
  fail(e.message ?? String(e));
});
