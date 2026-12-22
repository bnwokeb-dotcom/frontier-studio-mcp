// scripts/skills-generate.mjs — generates the with/without-skill eval outputs.
//
// Usage:
//   node scripts/skills-generate.mjs --out <dir> [--dry-run] [--stub]
//        [--evals-root <dir>] [--skills-root <dir>] [--model <name>]
//        [--only <skill>] [--concurrency <n>]
//
// For every eval case in skills/evals/<skill>/evals.json this writes two files:
//   <out>/<skill>/<id>.md            — generated WITH the skill loaded
//   <out>/<skill>/<id>.without.md    — generated WITHOUT it (baseline)
//
// Auth order (never printed, key names only):
//   1. Vertex ADC via GOOGLE_APPLICATION_CREDENTIALS (authorized_user refresh)
//   2. GEMINI_API_KEY against the Generative Language API
// If neither is usable the run fails loudly with the reason — it never writes
// placeholder text that the grader would score as a real result.
//
// --dry-run prints the job plan and exits without touching the network.
// --stub writes deterministic plumbing fixtures (proves the file layout and
// that the with-skill body really carries the SKILL.md text); stub output is
// NOT a measurement and must never be graded as one.

import { readdir, readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_MODEL = 'gemini-3.8-flash';
const DEFAULT_LOCATION = 'global';

function failUsage(message) {
  console.error(`[skills-generate] ERROR: ${message}`);
  process.exit(2);
}

function log(message) {
  // stderr only: stdout carries the JSON plan/result for programmatic use.
  console.error(`[skills-generate] ${message}`);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- arguments

const args = process.argv.slice(2);
const opts = {
  evalsRoot: join(repoRoot, 'skills', 'evals'),
  skillsRoot: join(repoRoot, '.agents', 'skills'),
  out: null,
  dryRun: false,
  stub: false,
  model: DEFAULT_MODEL,
  only: null,
  concurrency: 2,
};

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--dry-run') opts.dryRun = true;
  else if (a === '--stub') opts.stub = true;
  else if (a === '--out') opts.out = args[++i];
  else if (a === '--evals-root') opts.evalsRoot = args[++i];
  else if (a === '--skills-root') opts.skillsRoot = args[++i];
  else if (a === '--model') opts.model = args[++i];
  else if (a === '--only') opts.only = args[++i];
  else if (a === '--concurrency') opts.concurrency = Number(args[++i]);
  else failUsage(`unknown argument: ${a}`);
}

if (!opts.out) failUsage('--out <dir> is required');
if (!Number.isFinite(opts.concurrency) || opts.concurrency < 1) failUsage('--concurrency must be >= 1');
opts.out = resolve(opts.out);
opts.evalsRoot = resolve(opts.evalsRoot);
opts.skillsRoot = resolve(opts.skillsRoot);

// ------------------------------------------------------------------- plan

async function buildPlan() {
  if (!(await exists(opts.evalsRoot))) failUsage(`evals root not found: ${opts.evalsRoot}`);
  if (!(await exists(opts.skillsRoot))) failUsage(`skills root not found: ${opts.skillsRoot}`);

  const skillDirs = (await readdir(opts.evalsRoot, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .filter((name) => (opts.only ? name === opts.only : true));

  if (skillDirs.length === 0) failUsage(`no skill directories under ${opts.evalsRoot}`);

  const jobs = [];
  for (const skill of skillDirs) {
    const evalsPath = join(opts.evalsRoot, skill, 'evals.json');
    if (!(await exists(evalsPath))) failUsage(`missing eval definitions: ${evalsPath}`);

    let defs;
    try {
      defs = JSON.parse(await readFile(evalsPath, 'utf8'));
    } catch (e) {
      failUsage(`cannot parse ${evalsPath}: ${e.message}`);
    }
    if (!Array.isArray(defs.evals) || defs.evals.length === 0) {
      failUsage(`no eval cases defined in ${evalsPath}`);
    }

    const skillPath = join(opts.skillsRoot, skill, 'SKILL.md');
    if (!(await exists(skillPath))) failUsage(`missing skill text: ${skillPath}`);
    const skillText = await readFile(skillPath, 'utf8');
    if (skillText.trim().length === 0) failUsage(`empty skill text: ${skillPath}`);

    for (const evalCase of defs.evals) {
      if (!evalCase.prompt) failUsage(`eval ${skill}#${evalCase.id} has no prompt`);
      for (const variant of ['with', 'without']) {
        jobs.push({
          skill,
          id: evalCase.id,
          variant,
          prompt: evalCase.prompt,
          hasSkillText: variant === 'with',
          skillText: variant === 'with' ? skillText : null,
          outPath: join(opts.out, skill, variant === 'with' ? `${evalCase.id}.md` : `${evalCase.id}.without.md`),
        });
      }
    }
  }
  return jobs;
}

// ------------------------------------------------------------------- auth

async function vertexAccessToken(credsPath) {
  let creds;
  try {
    creds = JSON.parse(await readFile(credsPath, 'utf8'));
  } catch {
    throw new Error('ADC credentials file is not readable');
  }
  if (creds.type !== 'authorized_user' || !creds.refresh_token) {
    throw new Error('ADC credentials are not an authorized_user file');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.client_id ?? '',
      client_secret: creds.client_secret ?? '',
      refresh_token: creds.refresh_token,
      grant_type: 'refresh_token',
    }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`token refresh rejected: ${body.error_description ?? body.error ?? res.status}`);
  }
  return { token: body.access_token, quotaProject: creds.quota_project_id ?? null };
}

async function resolveLane() {
  const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const project = process.env.GCP_PROJECT_ID?.trim();
  if (adcPath && project) {
    const { token, quotaProject } = await vertexAccessToken(adcPath);
    log(`auth: vertex ADC (project ${project}, quota ${quotaProject ?? 'unset'})`);
    return { kind: 'vertex', token, project, location: process.env.GCP_LOCATION?.trim() || DEFAULT_LOCATION };
  }
  const key = process.env.GEMINI_API_KEY?.trim();
  if (key) {
    log('auth: GEMINI_API_KEY (Generative Language API)');
    return { kind: 'gemini', key };
  }
  throw new Error(
    'no usable credentials — set GOOGLE_APPLICATION_CREDENTIALS + GCP_PROJECT_ID (Vertex ADC) or GEMINI_API_KEY',
  );
}

// -------------------------------------------------------------- generation

function buildRequest(job) {
  const parts = [{ text: job.prompt }];
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 4096 },
  };
  if (job.skillText) {
    body.systemInstruction = { parts: [{ text: job.skillText }] };
  }
  return body;
}

async function callModel(lane, job, model) {
  const body = buildRequest(job);
  let url;
  const headers = { 'content-type': 'application/json' };
  if (lane.kind === 'vertex') {
    url = `https://aiplatform.googleapis.com/v1/projects/${lane.project}/locations/${lane.location}/publishers/google/models/${model}:generateContent`;
    headers.authorization = `Bearer ${lane.token}`;
  } else {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    headers['x-goog-api-key'] = lane.key;
  }

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const raw = await res.text();
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`HTTP ${res.status}: unreadable response body`);
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? raw.slice(0, 200);
    const status = json?.error?.status ?? '';
    throw new Error(`HTTP ${res.status}${status ? ` ${status}` : ''}: ${msg}`);
  }
  const candidate = json.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('\n')
    .trim();
  if (!text) {
    const reason = candidate?.finishReason ?? 'no text part';
    throw new Error(`empty completion (${reason})`);
  }
  return {
    text,
    usage: json.usageMetadata ?? null,
  };
}

async function runJob(lane, job, model, attempt = 1) {
  try {
    const { text, usage } = await callModel(lane, job, model);
    await mkdir(dirname(job.outPath), { recursive: true });
    await writeFile(job.outPath, text.endsWith('\n') ? text : `${text}\n`, 'utf8');
    return {
      skill: job.skill,
      id: job.id,
      variant: job.variant,
      ok: true,
      chars: text.length,
      tokens: usage?.totalTokenCount ?? null,
    };
  } catch (e) {
    const message = e.message ?? String(e);
    const retryable = /HTTP (429|500|503)/.test(message);
    if (retryable && attempt < 3) {
      const waitMs = 2000 * attempt;
      log(`retry ${attempt} in ${waitMs}ms — ${job.skill}#${job.id} ${job.variant}: ${message}`);
      await new Promise((r) => setTimeout(r, waitMs));
      return runJob(lane, job, model, attempt + 1);
    }
    return { skill: job.skill, id: job.id, variant: job.variant, ok: false, error: message };
  }
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

// ------------------------------------------------------------------- main

const jobs = await buildPlan();

if (opts.dryRun) {
  console.log(
    JSON.stringify(
      {
        mode: 'dry-run',
        model: opts.model,
        out: opts.out,
        jobCount: jobs.length,
        skills: [...new Set(jobs.map((j) => j.skill))],
        jobs: jobs.map((j) => ({
          skill: j.skill,
          id: j.id,
          variant: j.variant,
          hasSkillText: j.hasSkillText,
          outPath: j.outPath,
        })),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

if (opts.stub) {
  const results = [];
  for (const job of jobs) {
    const body = job.hasSkillText
      ? `${job.skillText}\n\n---\n\nPROMPT: ${job.prompt}\n\nSTUB BODY — not a measurement.\n`
      : `PROMPT: ${job.prompt}\n\nSTUB BODY — not a measurement.\n`;
    await mkdir(dirname(job.outPath), { recursive: true });
    await writeFile(job.outPath, body, 'utf8');
    results.push({ skill: job.skill, id: job.id, variant: job.variant, ok: true, chars: body.length, tokens: null });
  }
  console.log(JSON.stringify({ mode: 'stub', out: opts.out, results }, null, 2));
  process.exit(0);
}

let lane;
try {
  lane = await resolveLane();
} catch (e) {
  log(`FATAL: ${e.message}`);
  console.log(JSON.stringify({ mode: 'run', ok: false, error: e.message, jobs: jobs.length }, null, 2));
  process.exit(2);
}

log(`generating ${jobs.length} outputs with ${opts.model} (concurrency ${opts.concurrency})`);
const results = await pool(jobs, opts.concurrency, (job) => runJob(lane, job, opts.model));

const failed = results.filter((r) => !r.ok);
const totalTokens = results.reduce((s, r) => s + (r.tokens ?? 0), 0);

console.log(
  JSON.stringify(
    {
      mode: 'run',
      model: opts.model,
      out: opts.out,
      ok: failed.length === 0,
      generated: results.length - failed.length,
      failed: failed.length,
      totalTokens,
      results,
    },
    null,
    2,
  ),
);

if (failed.length > 0) {
  log(`${failed.length} of ${results.length} generations failed`);
  process.exit(1);
}
log(`done: ${results.length} outputs, ${totalTokens} tokens`);
