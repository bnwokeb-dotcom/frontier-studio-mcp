// scripts/qc-apply-verdicts.mjs — Seal the loop: write the verdicts of a
// recorded calibration run back into the film's jobs.json and shots takes[].
//
//   node --env-file=... scripts/qc-apply-verdicts.mjs --film film_snow_wyrm_test \
//     --run test/fixtures/qc/snow_wyrm_calibration_2026-12-21.json [--dry-run]
//
// Only items whose id is a job id are applied; staging plates are skipped.
// Verdict mapping: kept → kept, rejected → rejected, needs_review → needs_review.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { studioPaths } from '../dist/store/paths.js';
import { readJobs, updateJob } from '../dist/store/jobs.js';
import { takeVerdictFor, upsertTake } from '../dist/store/takes.js';

const REPO = process.cwd();
for (const raw of readFileSync(join(REPO, '.env'), 'utf8').split(/\r?\n/)) {
  const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (!m) continue;
  let val = m[2].trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
  if (!(m[1] in process.env)) process.env[m[1]] = val;
}

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};
const filmId = opt('film');
const runPath = opt('run');
const dryRun = argv.includes('--dry-run');
if (!filmId || !runPath) {
  console.error('usage: node scripts/qc-apply-verdicts.mjs --film <film_id> --run <calibration.json> [--dry-run]');
  process.exit(1);
}

const root = process.env.STUDIO_ROOT ?? join(REPO, 'studio_data');
const paths = studioPaths(root);
const run = JSON.parse(readFileSync(existsSync(runPath) ? runPath : join(REPO, runPath), 'utf8'));
const jobs = await readJobs(paths, filmId);
const jobIds = new Set(jobs.map((j) => j.job_id));

let applied = 0;
let skipped = 0;
for (const item of run.items) {
  if (!jobIds.has(item.id)) { skipped += 1; continue; }
  const job = jobs.find((j) => j.job_id === item.id);
  if (dryRun) {
    console.log(`would apply ${item.id} (${job.shot_id}): ${job.qc_verdict ?? 'none'} -> ${item.verdict} score=${item.score}`);
    applied += 1;
    continue;
  }
  await updateJob(paths, filmId, item.id, (entry) => ({
    ...entry,
    qc_verdict: item.verdict,
    qc_score: item.score,
    qc_method: item.qcMethod,
    qc_issues: item.reasons ?? [],
  }));
  await upsertTake(paths, filmId, job.shot_id, {
    jobId: item.id,
    verdict: takeVerdictFor(item.verdict),
    ...(job.actual_cost_usd !== undefined ? { costUsd: job.actual_cost_usd } : {}),
    notes: `qc_score=${item.score} method=${item.qcMethod}`,
  });
  applied += 1;
}
console.log(`${dryRun ? 'dry-run: ' : ''}applied ${applied} verdicts, skipped ${skipped} non-job items (film ${filmId})`);
