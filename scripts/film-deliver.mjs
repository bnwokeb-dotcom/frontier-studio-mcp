// scripts/film-deliver.mjs — link-lane delivery for finished renders.
//
// Usage:
//   node scripts/film-deliver.mjs --link-lane <render.mp4> <channel-id> [--out <dir>] [--ttl-hours <n>] [--purge-after-hours <n>]
//
// Lane:
//   --link-lane   Publish to Cloudflare R2 via uploadToR2, return a signed
//                 expiring URL (unlimited size), auto-purge after
//                 --purge-after-hours (default 24h). No Telegram bot
//                 credentials required.
//
//   --native-lane Send via Telegram Bot API /sendDocument (max 50 MB).
//                 Requires TELEGRAM_BOT_TOKEN + TELEGRAM_CHANNEL_ID env.
//                 Not implemented yet — awaiting api_id/api_hash.
//
// Auto-delete:
//   Writes a .url sidecar with the signed URL and an expiry timestamp, plus
//   a .purge file so a cron can delete both the R2 object and the sidecar
//   after --purge-after-hours. Telegram channel auto-delete is client-side
//   only and cannot be enforced from the API.
//
// Env (never printed, key names only):
//   TELEGRAM_CHANNEL_ID — required for --link-lane
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY — required

import { deliverLinkLane } from './lib/link_lane.mjs';
import { uploadToR2 } from '../dist/storage/r2.js';

function fail(message, code = 2) {
  console.error(`[film-deliver] ERROR: ${message}`);
  process.exit(code);
}

function log(message) {
  console.error(`[film-deliver] ${message}`);
}

const args = process.argv.slice(2);
let linkLane = false;
let nativeLane = false;
let renderPath = null;
let channelId = null;
let outDir = null;
let ttlHours = 24;
let purgeAfterHours = 24;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--link-lane') linkLane = true;
  else if (a === '--native-lane') nativeLane = true;
  else if (a === '--out') outDir = args[++i];
  else if (a === '--ttl-hours') ttlHours = Number(args[++i]);
  else if (a === '--purge-after-hours') purgeAfterHours = Number(args[++i]);
  else if (renderPath === null) renderPath = a;
  else if (channelId === null) channelId = a;
}

if (!linkLane && !nativeLane) fail('specify --link-lane or --native-lane');
if (!renderPath) fail('--render-path is required');
if (!channelId) fail('--channel-id is required');
if (!Number.isFinite(ttlHours) || ttlHours < 1) fail('--ttl-hours must be >= 1');
if (!Number.isFinite(purgeAfterHours) || purgeAfterHours < 0) fail('--purge-after-hours must be >= 0');

if (nativeLane) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) fail('TELEGRAM_BOT_TOKEN env var missing');
  if (!process.env.TELEGRAM_CHANNEL_ID?.trim()) fail('TELEGRAM_CHANNEL_ID is required for --native-lane');
  fail('native lane not implemented yet — awaiting api_id/api_hash', 1);
}

const channelEnv = process.env.TELEGRAM_CHANNEL_ID?.trim();
if (!channelEnv) fail('TELEGRAM_CHANNEL_ID is required for --link-lane');

async function main() {
  log(`link lane: render=${renderPath} channel=${channelId} ttl=${ttlHours}h purge=${purgeAfterHours}h`);

  const result = await deliverLinkLane({
    renderPath,
    channelId,
    uploader: uploadToR2,
    now: () => Date.now(),
    outDir,
    ttlHours,
    purgeAfterHours,
  });

  log(`sidecar written: ${result.sidecar_path}`);
  log(`purge file written: ${result.purge_path}`);
  log(`public URL: ${result.url}`);
  log(`expires: ${result.expires_at}`);

  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => {
  fail(e.message ?? String(e));
});
