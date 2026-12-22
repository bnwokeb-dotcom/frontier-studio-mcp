// scripts/skills-eval.mjs — deterministic grader for the directing-skill evals.
//
// Usage:
//   node scripts/skills-eval.mjs <outputsDir> [--min-pass-rate <0..1>]
//
// Eval definitions live in skills/evals/<skill>/evals.json (prompts + checks).
// Candidate outputs are plain text files laid out as:
//   <outputsDir>/<skill>/<id>.md            — generated WITH the skill loaded
//   <outputsDir>/<skill>/<id>.without.md    — generated WITHOUT it (baseline)
// The grader is deliberately dumb: substring/regex checks only, no LLM judge.
// Missing outputs are reported as missing, never silently scored. The JSON
// report goes to stdout; exit 0 = graded (and above any --min-pass-rate floor
// for the with-skill variant), 1 = below floor, 2 = usage/IO error.

import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evalsRoot = join(repoRoot, 'skills', 'evals');

function failUsage(message) {
  console.error(`[skills-eval] ERROR: ${message}`);
  process.exit(2);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function gradeCheck(check, text) {
  try {
    if (check.type === 'contains') {
      return { name: check.name, pass: text.toLowerCase().includes(String(check.pattern).toLowerCase()) };
    }
    if (check.type === 'not_contains') {
      return { name: check.name, pass: !text.toLowerCase().includes(String(check.pattern).toLowerCase()) };
    }
    if (check.type === 'regex') {
      return { name: check.name, pass: new RegExp(check.pattern, 'i').test(text) };
    }
    return { name: check.name, pass: false, detail: `unknown check type: ${check.type}` };
  } catch (e) {
    return { name: check.name, pass: false, detail: `check error: ${e.message}` };
  }
}

const args = process.argv.slice(2);
let minPassRate = null;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--min-pass-rate') {
    minPassRate = Number(args[++i]);
    if (!Number.isFinite(minPassRate) || minPassRate < 0 || minPassRate > 1) {
      failUsage('--min-pass-rate must be a number in [0, 1]');
    }
  } else if (args[i].startsWith('-')) {
    failUsage(`unknown flag: ${args[i]}`);
  } else {
    positional.push(args[i]);
  }
}
if (positional.length !== 1) {
  failUsage('usage: skills-eval.mjs <outputsDir> [--min-pass-rate <0..1>]');
}
const outputsDir = resolve(positional[0]);
if (!(await exists(outputsDir))) failUsage(`outputs directory not found: ${outputsDir}`);
if (!(await stat(outputsDir)).isDirectory()) failUsage(`outputs path is not a directory: ${outputsDir}`);

const skillDirs = (await readdir(evalsRoot, { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const results = [];
for (const skill of skillDirs) {
  let defs;
  try {
    defs = JSON.parse(await readFile(join(evalsRoot, skill, 'evals.json'), 'utf8'));
  } catch (e) {
    failUsage(`cannot load eval definitions for ${skill}: ${e.message}`);
  }
  const ids = (defs.evals ?? []).map((e) => e.id);
  if (new Set(ids).size !== ids.length) failUsage(`duplicate eval ids in definitions for ${skill}`);
  for (const evalCase of defs.evals ?? []) {
    for (const variant of ['with', 'without']) {
      const fileName = variant === 'with' ? `${evalCase.id}.md` : `${evalCase.id}.without.md`;
      const outPath = join(outputsDir, skill, fileName);
      if (!(await exists(outPath))) {
        results.push({ skill, id: evalCase.id, variant, present: false, passed: 0, total: (evalCase.checks ?? []).length, checks: [] });
        continue;
      }
      const text = await readFile(outPath, 'utf8');
      const checks = (evalCase.checks ?? []).map((c) => gradeCheck(c, text));
      results.push({
        skill,
        id: evalCase.id,
        variant,
        present: true,
        passed: checks.filter((c) => c.pass).length,
        total: checks.length,
        checks,
      });
    }
  }
}

function summarize(variant) {
  // Denominator = ALL defined checks. Missing outputs count their checks in
  // the total with zero passes — omission can never inflate the rate.
  const rows = results.filter((r) => r.variant === variant);
  const present = rows.filter((r) => r.present);
  const passed = rows.reduce((s, r) => s + r.passed, 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  return { present: present.length, defined: rows.length, passed, total, passRate: total === 0 ? 0 : passed / total };
}

const summary = { with: summarize('with'), without: summarize('without') };
const report = { generatedAt: new Date().toISOString(), results, summary };
console.log(JSON.stringify(report, null, 2));

if (minPassRate !== null && summary.with.passRate < minPassRate) {
  console.error(`[skills-eval] with-skill pass rate ${summary.with.passRate.toFixed(2)} below floor ${minPassRate}`);
  process.exit(1);
}
