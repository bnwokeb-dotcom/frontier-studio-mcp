// render-snow-seq.mjs — full seq01 render pass via real MCP tools + assemble.
// Usage: npx tsx scripts/render-snow-seq.mjs
// Budget law applies per shot (film budget $5, spent tracked in film.json).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { readFileSync } from 'node:fs';
try {
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
} catch { /* env may already be exported */ }

const FILM = 'film_snow_wyrm_test';
const PLAN = [
  ['sc01-shot02', 'turbo'],
  ['sc01-shot03', 'standard'],
  ['sc01-shot04', 'standard'],
  ['sc01-shot05', 'standard'],
  ['sc01-shot06', 'standard'],
  ['sc01-shot07', 'standard'],
  ['sc01-shot08', 'standard'],
];

const cfg = loadConfig();
if (!cfg.studioLive) { console.error('STUDIO_LIVE=1 required'); process.exit(1); }
const server = buildServer({ studioRoot: cfg.studioRoot });
const client = new Client({ name: 'snow-seq', version: '0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(a), client.connect(b)]);

const call = async (name, args) => {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) { console.error(`${name} ERROR:`, text); return null; }
  try { return JSON.parse(text); } catch { return { raw: text }; }
};

const results = [];
for (const [shotId, quality] of PLAN) {
  console.log(`\n=== ${shotId} (${quality}) ===`);
  const sub = await call('render_shot', { film_id: FILM, shot_id: shotId, quality, aspect_ratio: '21:9' });
  if (!sub?.job_id) { results.push({ shotId, status: 'submit_failed' }); continue; }
  console.log(' submitted:', sub.job_id, 'est $' + sub.estimated_cost_usd);
  let status = 'pending';
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await call('job_status', { film_id: FILM, job_id: sub.job_id });
    if (!st) break;
    status = st.status;
    process.stdout.write(`\r${status} ${st.progress ?? ''}   `);
    if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) break;
  }
  console.log('');
  if (status !== 'completed') { results.push({ shotId, status }); continue; }
  const dl = await call('job_download', { film_id: FILM, job_id: sub.job_id });
  console.log(' download:', JSON.stringify(dl));
  results.push({ shotId, status: 'completed', job_id: sub.job_id, qc: dl?.qc_verdict, score: dl?.qc_score, cost: dl?.actual_cost_usd });
}

console.log('\n=== ASSEMBLE ===');
const asm = await call('film_assemble', { film_id: FILM });
console.log('assemble:', JSON.stringify(asm, null, 2));
console.log('\n=== SUMMARY ===');
for (const r of results) console.log(JSON.stringify(r));
const film = await call('film_show', { film_id: FILM });
console.log('film:', JSON.stringify({ spent_usd: film?.spent_usd, budget_usd: film?.budget_usd }));
await Promise.all([client.close(), server.close()]);
