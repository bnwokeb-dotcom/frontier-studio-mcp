// scripts/qc-calibrate.mjs — Live VLM critic calibration on the Snow Wyrm corpus.
//
// Runs the real auditTake() (signal gate + structured Gemini VLM critic) over
// the labelled manifest in test/fixtures/qc/snow_wyrm_corpus.json, computes
// the confusion matrix with the same gate as src/qa/calibration.ts, writes the
// recorded run to test/fixtures/qc/snow_wyrm_calibration_<date>.json, and
// ledgers every VLM spend line + updates film.json spentUsd.
//
// Usage (from repo root):
//   node --env-file=.env scripts/qc-calibrate.mjs
//   node --env-file=.env scripts/qc-calibrate.mjs --only video_78df... --no-write --no-ledger
//
// Options:
//   --only <id[,id]>   run only the named manifest items (no fixture write unless --write)
//   --write            force fixture write even with --only
//   --no-write         do not write the fixture
//   --no-ledger        do not append ledger lines / update spentUsd
//   --out <path>       fixture output path override
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { readFile, appendFile, mkdtemp, rm } from 'node:fs/promises';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { auditTake } from '../dist/qa/critic.js';
import { evaluateCalibration } from '../dist/qa/calibration.js';
import { resolveCriticAuth } from '../dist/qa/auth.js';
import { studioPaths } from '../dist/store/paths.js';
import { resolveShotAuditRefs } from '../dist/tools/video.js';
import { recordSpend } from '../dist/budget.js';

const execFile = promisify(execFileCb);

const REPO = process.cwd();
const MANIFEST = join(REPO, 'test', 'fixtures', 'qc', 'snow_wyrm_corpus.json');
const DEFAULT_OUT = join(REPO, 'test', 'fixtures', 'qc', 'snow_wyrm_calibration_2026-12-21.json');
const THRESHOLD = 8.5;

function parseArgs(argv) {
  const opts = { only: null, write: undefined, ledger: true, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') opts.only = new Set(String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--write') opts.write = true;
    else if (a === '--no-write') opts.write = false;
    else if (a === '--no-ledger') opts.ledger = false;
    else if (a === '--out') opts.out = resolve(REPO, String(argv[++i] ?? DEFAULT_OUT));
    else if (a === '--help' || a === '-h') {
      console.log('usage: node --env-file=.env scripts/qc-calibrate.mjs [--only id,id] [--write|--no-write] [--no-ledger] [--out path]');
      process.exit(0);
    }
  }
  if (opts.write === undefined) opts.write = opts.only ? false : true;
  return opts;
}

function loadEnvFile() {
  const envPath = join(REPO, '.env');
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function makeStillClip(pngPath, outPath) {
  await execFile('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-loop', '1', '-i', pngPath,
    '-t', '1.5', '-r', '24',
    '-vf', "scale='min(640,iw)':-2,format=yuv420p",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    outPath,
  ]);
}

async function main() {
  loadEnvFile();
  const opts = parseArgs(process.argv.slice(2));
  const criticAuth = await resolveCriticAuth(resolve(REPO, 'studio_data'));
  if (!criticAuth.criticApiKey && !criticAuth.criticVertex) {
    console.error('No critic credentials: set GEMINI_API_KEY or configure ADC (GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID)');
    process.exit(2);
  }
  if (criticAuth.criticVertex) {
    console.log(
      `critic auth: ${criticAuth.criticApiKey ? 'API key first, ' : ''}Vertex ADC fallback (project=${criticAuth.criticVertex.projectId}, location=${criticAuth.criticVertex.location})`,
    );
  }

  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const filmRootAbs = resolve(REPO, manifest.film_root);
  const paths = studioPaths(resolve(REPO, 'studio_data'));
  const filmId = manifest.film_id;

  const selected = manifest.items.filter((it) => !opts.only || opts.only.has(it.id));
  if (opts.only && selected.length === 0) {
    console.error(`--only matched no manifest items: ${[...opts.only].join(', ')}`);
    process.exit(2);
  }

  const tmp = await mkdtemp(join(tmpdir(), 'fsm-qc-calibration-'));
  const ledgerLines = [];
  let totalUsd = 0;
  let totalTokens = 0;
  const itemResults = [];
  const shotCache = new Map();

  async function loadShot(shotId) {
    if (shotCache.has(shotId)) return shotCache.get(shotId);
    const shot = JSON.parse(await readFile(join(filmRootAbs, 'shots', `${shotId}.json`), 'utf8'));
    shotCache.set(shotId, shot);
    return shot;
  }

  for (const item of selected) {
    const shot = await loadShot(item.shotId);
    const refs = await resolveShotAuditRefs(paths, filmId, shot.refs ?? [], shot.id);
    const dialogueLines = (shot.audioBlock?.dialogue ?? []).map((d) => d.line).filter(Boolean);
    const durationS = item.kind === 'staging_plate' ? 1.5 : Number(shot.durationS ?? 4);

    let mp4Path;
    if (item.kind === 'staging_plate') {
      mp4Path = join(tmp, `${item.id}.mp4`);
      await makeStillClip(join(filmRootAbs, item.path), mp4Path);
    } else {
      mp4Path = join(filmRootAbs, item.path);
    }

    const audit = await auditTake({
      mp4Path,
      shotId: item.shotId,
      expectedAction: shot.action ?? '',
      durationS,
      referenceSheetPath: refs.referenceSheetPath,
      referenceSheetPaths: refs.referenceSheetPaths,
      referencePlatePath: refs.referencePlatePath,
      stagedPlatePath: refs.stagedPlatePath,
      successorPlatePath: refs.successorPlatePath,
      dialogueLines,
      ...criticAuth,
      threshold: THRESHOLD,
    });

    const row = {
      id: item.id,
      kind: item.kind,
      shotId: item.shotId,
      expected: item.expected,
      path: item.path,
      verdict: audit.verdict,
      score: audit.score,
      qcMethod: audit.qcMethod,
      reasons: audit.reasons,
      dimensions: audit.dimensions,
      metrics: audit.metrics,
      sampleFrameCount: audit.sampleFramePaths.length,
      vlm: audit.vlm,
    };
    itemResults.push(row);

    if (audit.vlm) {
      totalUsd += audit.vlm.estimatedUsd;
      totalTokens += audit.vlm.totalTokens;
      ledgerLines.push({
        ts: new Date().toISOString(),
        film_id: filmId,
        tool: 'qc_calibration',
        lane: 'gemini',
        shot_id: item.shotId,
        job_id: item.id,
        cost_usd: audit.vlm.estimatedUsd,
        verdict: audit.verdict,
        model: audit.vlm.model,
        prompt_tokens: audit.vlm.promptTokens,
        candidate_tokens: audit.vlm.candidateTokens,
        total_tokens: audit.vlm.totalTokens,
        estimated: true,
        note: 'corpus calibration',
      });
    }

    const dimSummary = audit.dimensions
      ? ` avg=${audit.score} id=${audit.dimensions.identity_match} act=${audit.dimensions.action_match} mot=${audit.dimensions.motion_naturalness}`
      : '';
    console.log(
      `${audit.verdict.padEnd(12)} ${row.qcMethod.padEnd(10)} ${item.kind === 'staging_plate' ? 'plate' : 'take '} ${item.expected === 'kept' ? 'kept-expect' : 'bad -expect'} ${item.id} (${item.shotId})${dimSummary}${audit.reasons.length ? ` reasons=${audit.reasons.join('|')}` : ''}${audit.vlm ? ` $${audit.vlm.estimatedUsd}` : ''}`,
    );
    await sleep(400);
  }

  const gate = evaluateCalibration(
    itemResults.map(({ id, expected, verdict, score, qcMethod, kind }) => ({ id, expected, verdict, score, qcMethod, kind })),
  );

  // Mutation probe: re-audit one kept take with all references stripped.
  let mutation;
  const mutationId = 'video_78df9a22a317ecf911b2b31e';
  const mutated = itemResults.find((r) => r.id === mutationId) ?? itemResults.find((r) => r.kind === 'take' && r.expected === 'kept');
  if (mutated) {
    const shot = await loadShot(mutated.shotId);
    const dialogueLines = (shot.audioBlock?.dialogue ?? []).map((d) => d.line).filter(Boolean);
    const noRefsAudit = await auditTake({
      mp4Path: join(filmRootAbs, mutated.path),
      shotId: mutated.shotId,
      expectedAction: shot.action ?? '',
      durationS: Number(shot.durationS ?? 4),
      dialogueLines,
      ...criticAuth,
      threshold: THRESHOLD,
    });
    if (noRefsAudit.vlm) {
      totalUsd += noRefsAudit.vlm.estimatedUsd;
      totalTokens += noRefsAudit.vlm.totalTokens;
      ledgerLines.push({
        ts: new Date().toISOString(),
        film_id: filmId,
        tool: 'qc_calibration',
        lane: 'gemini',
        shot_id: mutated.shotId,
        job_id: `${mutated.id}#mutation-no-refs`,
        cost_usd: noRefsAudit.vlm.estimatedUsd,
        verdict: noRefsAudit.verdict,
        model: noRefsAudit.vlm.model,
        prompt_tokens: noRefsAudit.vlm.promptTokens,
        candidate_tokens: noRefsAudit.vlm.candidateTokens,
        total_tokens: noRefsAudit.vlm.totalTokens,
        estimated: true,
        note: 'reference-drop mutation probe',
      });
    }
    mutation = {
      takeId: mutated.id,
      shotId: mutated.shotId,
      withRefs: {
        verdict: mutated.verdict,
        score: mutated.score,
        qcMethod: mutated.qcMethod,
        identity_match: mutated.dimensions?.identity_match ?? null,
        dimensions: mutated.dimensions,
      },
      withoutRefs: {
        verdict: noRefsAudit.verdict,
        score: noRefsAudit.score,
        qcMethod: noRefsAudit.qcMethod,
        identity_match: noRefsAudit.dimensions?.identity_match ?? null,
        dimensions: noRefsAudit.dimensions,
        reasons: noRefsAudit.reasons,
      },
      identityChanged:
        (mutated.dimensions?.identity_match ?? null) !== (noRefsAudit.dimensions?.identity_match ?? null),
      estimatedUsd: noRefsAudit.vlm?.estimatedUsd ?? 0,
    };
    console.log(
      `mutation ${mutation.takeId}: withRefs id=${mutation.withRefs.identity_match} (${mutation.withRefs.verdict}) -> withoutRefs id=${mutation.withoutRefs.identity_match} (${mutation.withoutRefs.verdict})`,
    );
  }

  const model = itemResults.find((r) => r.vlm)?.vlm?.model ?? process.env.QC_VLM_MODEL ?? 'gemini-3.8-flash';
  const run = {
    corpus: manifest.corpus,
    film_id: manifest.film_id,
    label_policy: manifest.label_policy,
    run_ts: new Date().toISOString(),
    model,
    threshold: THRESHOLD,
    estimatedUsd: round4(totalUsd),
    totalTokens,
    gate,
    items: itemResults,
    ...(mutation ? { mutation } : {}),
  };

  if (opts.write) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, JSON.stringify(run, null, 2) + '\n');
    console.log(`wrote ${opts.out}`);
  }

  if (opts.ledger && ledgerLines.length > 0) {
    await appendFile(paths.ledgerPath(filmId), ledgerLines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    await recordSpend(paths, filmId, round4(totalUsd));
    console.log(`ledgered ${ledgerLines.length} VLM calibration lines; spentUsd += $${round4(totalUsd)}`);
  }

  console.log(
    `\ncalibration: ${gate.passed ? 'PASSED' : 'FAILED'} | items=${itemResults.length} falseKept=${gate.matrix.falseKept} keptRejected=${gate.matrix.keptRejected} keptNeedsReview=${gate.matrix.keptNeedsReview} badNeedsReview=${gate.matrix.badNeedsReview} | est=$${round4(totalUsd)} tokens=${totalTokens}`,
  );
  if (!gate.passed) {
    for (const f of gate.failures) console.log(`  FAIL: ${f}`);
  }

  await rm(tmp, { recursive: true, force: true });
  process.exit(gate.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
