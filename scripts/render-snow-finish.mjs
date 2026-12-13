// render-snow-finish.mjs — recover shot08 poll, raise budget to working level, retake shot04, assemble.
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
const cfg = loadConfig();
const server = buildServer({ studioRoot: cfg.studioRoot });
const client = new Client({ name: 'snow-finish', version: '0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(a), client.connect(b)]);
const call = async (name, args) => {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) { console.error(`${name} ERROR:`, text); return null; }
  try { return JSON.parse(text); } catch { return { raw: text }; }
};
const poll = async (jobId) => {
  let status = 'pending';
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await call('job_status', { film_id: FILM, job_id: jobId });
    if (!st) { console.log(' (poll error, retrying)'); continue; }
    status = st.status;
    process.stdout.write(`\r${status} ${st.progress ?? ''}   `);
    if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) break;
  }
  console.log('');
  return status;
};

// 1) recover shot08 (job submitted before network drop)
console.log('=== recover sc01-shot08 job ===');
const s8 = await poll('video_5de23f7f4ff49a4a18f27051');
if (s8 === 'completed') console.log('download08:', JSON.stringify(await call('job_download', { film_id: FILM, job_id: 'video_5de23f7f4ff49a4a18f27051' })));

// 2) working budget (placeholder $5 -> $25, matches Last Deal precedent)
console.log('budget_set:', JSON.stringify(await call('budget_set', { film_id: FILM, budget_usd: 25 })));

// 3) retake flicker-rejected shot04
console.log('\n=== retake sc01-shot04 (standard) ===');
const sub = await call('render_shot', { film_id: FILM, shot_id: 'sc01-shot04', quality: 'standard', aspect_ratio: '21:9' });
console.log('submitted:', sub);
if (sub?.job_id) {
  const st = await poll(sub.job_id);
  if (st === 'completed') console.log('download04:', JSON.stringify(await call('job_download', { film_id: FILM, job_id: sub.job_id })));
}

// 4) assemble
console.log('\n=== ASSEMBLE ===');
console.log(JSON.stringify(await call('film_assemble', { film_id: FILM }), null, 2));
const film = await call('film_show', { film_id: FILM });
console.log('film spent/budget:', film?.spent_usd, '/', film?.budget_usd);
await Promise.all([client.close(), server.close()]);
