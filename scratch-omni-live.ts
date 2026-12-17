import { loadConfig } from './src/config.js';
import { OmniVideoLane } from './src/lanes/omni_video.js';
import { writeFileSync, mkdirSync, appendFileSync } from 'node:fs';

const log = (m) => { console.log(m); appendFileSync('/tmp/omni-live.log', m + '\n'); };
const cfg = loadConfig();
const lane = await OmniVideoLane.fromConfig(cfg);

const req = {
  prompt: 'a single candle flame on dark linen, static camera, 35mm film look, subtle flame flicker',
  durationS: 3,
  quality: 'turbo' as const,
  aspectRatio: '16:9',
};

log('SUBMITTING ' + JSON.stringify(req));
log('ESTIMATE=$' + lane.estimatePrice(req).toFixed(4));

const t0 = Date.now();
const ref = await lane.submit(req);
log('SUBMITTED jobId=' + ref.jobId + ' pollingUrl=' + (ref.pollingUrl ?? 'none'));

let status;
for (let i = 0; i < 60; i++) {
  status = await lane.status(ref);
  log(`[${Math.round((Date.now() - t0) / 1000)}s] status=${status.status} progress=${status.progress ?? '?'}${status.errorVerbatim ? ' err=' + status.errorVerbatim : ''}`);
  if (status.status === 'completed' || status.status === 'failed' || status.status === 'cancelled' || status.status === 'expired') break;
  await new Promise((r) => setTimeout(r, 10000));
}

if (status.status !== 'completed') {
  log('NOT_COMPLETED ' + status.status + (status.errorVerbatim ? ' :: ' + status.errorVerbatim : ''));
  process.exit(1);
}

const art = await lane.result(ref);
mkdirSync('studio_data/proofs/omni', { recursive: true });
const path = 'studio_data/proofs/omni/candle-live.mp4';
writeFileSync(path, art.data);
log('ARTIFACT=' + path);
log('BYTES=' + art.data.length);
log('COST_USD=' + art.costUsd);
log('RESOLUTION=' + art.width + 'x' + art.height);
log('REAL_SECONDS=' + art.realSeconds);
log('ELAPSED_S=' + Math.round((Date.now() - t0) / 1000));
