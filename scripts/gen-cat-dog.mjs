// gen-cat-dog.mjs — one-off H3 text-to-video test: cat vs dog playful scuffle, 5s.
// Usage: npx tsx scripts/gen-cat-dog.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
try {
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
} catch { /* env may already be exported */ }
const { VultrLane } = await import('../src/lanes/vultr.js');
const { loadConfig } = await import('../src/config.js');

const cfg = loadConfig();
if (!cfg.vultrApiKey) { console.error('VULTR_INFERENCE_API_KEY not set'); process.exit(1); }
const lane = new VultrLane(cfg.vultrApiKey);
console.log('model:', await lane.verifyModel());

const prompt = [
  'Live-action, cinematic realism, 24fps.',
  '[Shot 1] A ginger cat and a medium mixed-breed dog in a playful scuffle on a living-room rug: the cat swats with soft paws and arches, the dog play-bows, barks once, and mock-lunges without contact bites. No injuries, no aggression — pure play behavior.',
  'Camera: 35mm, slow push-in at floor level, handheld subtle sway — stay with the animals at their height.',
  'Cinematic Physics: warm practical lamp light from frame-left, shallow depth of field, dust motes in the light.',
  'overall_soundscape: room tone; playful bark, cat chirps and soft paw thumps on rug.',
  'non_diegetic_music: N/A',
].join('\n');

const req = { prompt, durationS: 5, aspectRatio: '16:9', quality: 'standard' };
console.log('estimate USD:', lane.estimatePrice(req));
const job = await lane.submit(req);
console.log('submitted:', job.jobId);

let status = 'pending';
const deadline = Date.now() + 8 * 60 * 1000;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 10000));
  const st = await lane.status(job);
  status = st.status;
  process.stdout.write(`\r${status} ${st.progress ?? ''}   `);
  if (['completed', 'failed', 'cancelled', 'expired'].includes(status)) break;
}
console.log('');
if (status !== 'completed') { console.error('ended', status); process.exit(1); }
const art = await lane.result(job);
const outDir = new URL('../studio_data/clips/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(outDir, { recursive: true });
const out = `${outDir}cat_dog_fight_5s.mp4`;
writeFileSync(out, art.data);
console.log('saved:', out, 'bytes:', art.data.length, 'actual_cost_usd:', art.costUsd, 'dims:', art.width, 'x', art.height);
