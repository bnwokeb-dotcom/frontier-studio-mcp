// render-snow-retakes.mjs — staged retakes for shots 01/04/06 via real MCP tools.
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
const ROOT = 'C:/Users/hp/Documents/PROJECTS/frontier-studio-mcp/studio_data';
const PLAN = [
  { shot: 'sc01-shot01', quality: 'standard', first_frame_path: `${ROOT}/films/${FILM}/refs/shot01_staged.png`, strict_staging: true },
  { shot: 'sc01-shot04', quality: 'turbo', chain_from_shot_id: 'sc01-shot03' },
  { shot: 'sc01-shot06', quality: 'standard', chain_from_shot_id: 'sc01-shot05' },
];

const cfg = loadConfig();
if (!cfg.studioLive) { console.error('STUDIO_LIVE=1 required'); process.exit(1); }
const server = buildServer({ studioRoot: cfg.studioRoot });
const client = new Client({ name: 'snow-retakes', version: '0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(a), client.connect(b)]);
const call = async (name, args) => {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) { console.error(`${name} ERROR:`, text); return null; }
  try { return JSON.parse(text); } catch { return { raw: text }; }
};

for (const step of PLAN) {
  console.log(`\n=== ${step.shot} (${step.quality}) ===`);
  const { shot, ...rest } = step;
  const sub = await call('render_shot', { film_id: FILM, shot_id: shot, aspect_ratio: '21:9', ...rest });
  if (!sub?.job_id) { console.log(' submit failed'); continue; }
  console.log(' submitted:', sub.job_id, 'est $' + sub.estimated_cost_usd);
  let status = 'pending';
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await call('job_status', { film_id: FILM, job_id: sub.job_id });
    if (!st) { console.log(' (poll error, retrying)'); continue; }
    status = st.status;
    process.stdout.write(`\r${status} ${st.progress ?? ''}   `);
    if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) break;
  }
  console.log('');
  if (status !== 'completed') { console.log(' ended', status); continue; }
  console.log(' download:', JSON.stringify(await call('job_download', { film_id: FILM, job_id: sub.job_id })));
}
console.log('\n=== ASSEMBLE ===');
const asm = await call('film_assemble', { film_id: FILM });
console.log(JSON.stringify({ duration_s: asm?.duration_s, output: asm?.output_rough_cut, clips: asm?.total_clips }));
await Promise.all([client.close(), server.close()]);
