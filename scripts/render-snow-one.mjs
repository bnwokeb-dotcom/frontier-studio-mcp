// render-snow-one.mjs — live proof render: one Snow Wyrm shot via the real MCP tools.
// Usage: npx tsx scripts/render-snow-one.mjs [shot_id] [quality]
// Requires STUDIO_LIVE=1 + VULTR key in .env (loadConfig). Budget law applies.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { readFileSync } from 'node:fs';
// loadConfig reads process.env only — hydrate from repo .env (never printed).
try {
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
} catch { /* .env optional when env already exported */ }

const shotId = process.argv[2] ?? 'sc01-shot01';
const quality = process.argv[3] ?? 'standard';
const firstFramePath = process.argv[4] ?? '';
const FILM = 'film_snow_wyrm_test';
const cfg = loadConfig();
if (!cfg.studioLive) { console.error('STUDIO_LIVE=1 required'); process.exit(1); }

const server = buildServer({ studioRoot: cfg.studioRoot });
const client = new Client({ name: 'snow-render', version: '0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(a), client.connect(b)]);

const call = async (name, args) => {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) { console.error(`${name} ERROR:`, text); process.exit(1); }
  try { return JSON.parse(text); } catch { console.log(text); return {}; }
};

console.log(`render_shot ${FILM}/${shotId} quality=${quality} aspect=21:9`);
const sub = await call('render_shot', { film_id: FILM, shot_id: shotId, quality, aspect_ratio: '21:9', ...(firstFramePath ? { first_frame_path: firstFramePath, strict_staging: true } : {}) });
console.log('submitted:', sub);
const jobId = sub.job_id;
if (!jobId) { console.error('no job_id in response'); process.exit(1); }

const deadline = Date.now() + 8 * 60 * 1000;
let status = 'pending';
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 10000));
  const st = await call('job_status', { film_id: FILM, job_id: jobId });
  status = st.status;
  process.stdout.write(`\r${status} ${st.progress ?? ''}   `);
  if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) break;
}
console.log('');
if (status !== 'completed') { console.error(`job ended ${status} — no download (reserve released by job_status)`); process.exit(1); }

const dl = await call('job_download', { film_id: FILM, job_id: jobId });
console.log('download:', JSON.stringify(dl, null, 2));
await Promise.all([client.close(), server.close()]);
