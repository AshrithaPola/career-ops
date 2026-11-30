#!/usr/bin/env node
/**
 * check-resume.mjs — run the FULL tailored-resume quality suite in one shot.
 *
 * Gate suite (run before every render):
 *   0. audit-requirements  — matrix -> JD: every req triaged, HARD sourced+drafted   (HARD, needs JD + matrix)
 *   1. lint                — mechanics: XYZ, verb-first, length, dashes               (HARD)
 *   2. audit-jd-coverage   — JD -> resume: are requirements covered?                 (HARD, needs JD)
 *   3. metric-traceability — resume -> sources: is every number real?                (HARD)
 *   4. lint-templating     — cross-resume reuse / proof-shape / type variety         (ADVISORY)
 *   5. unused-strengths    — [JD-RELEVANT] strengths surfaced-or-justified  (HARD, only with --strict + JD)
 *   6. estimate-pages      — pre-render page fit (trim before the single render)      (ADVISORY)
 *
 * Exit 1 if any HARD gate fails; 0 otherwise.
 *
 * Usage: node check-resume.mjs <tailored.md|resume.tex> [<jd-or-aggregate.md>] [--strict] [--out-dir <dir>]
 *   --strict (pipeline mode): also HARD-gate on unresolved [JD-RELEVANT] unused strengths
 *            (unused-strengths.mjs --strict). Default OFF — existing behavior unchanged.
 *   A .tex resume (resumeSubheading family) is first converted to markdown with lib/latex-resume-md.mjs
 *   (\resumeSubheading / \resumeProjectHeading -> headings, \resumeItem -> bullets, facts copied as-is),
 *   written to <out-dir>/<name>.md, and the same gates run on that file. <out-dir> defaults to
 *   output/<jd file name> when a JD is passed (so output/<co>-<role>/requirements-matrix.md is found),
 *   else output/<tex name>. The page limit is unchanged (config/resume-gates.json max_pages).
 */

import { execSync } from 'node:child_process';
import { dirname, join, basename } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { latexResumeToMarkdown } from './lib/latex-resume-md.mjs';

const USAGE = 'Usage: node check-resume.mjs <tailored.md|resume.tex> [<jd-or-aggregate.md>] [--strict] [--out-dir <dir>]';
const rawArgs = process.argv.slice(2);
const strict = rawArgs.includes('--strict');
let outDir = null;
const outIdx = rawArgs.indexOf('--out-dir');
if (outIdx !== -1) {
  outDir = rawArgs[outIdx + 1];
  if (!outDir || outDir.startsWith('--')) { console.error(USAGE); process.exit(2); }
  rawArgs.splice(outIdx, 2);
}
let [md, jd] = rawArgs.filter((a) => !a.startsWith('--'));
if (!md) {
  console.error(USAGE);
  process.exit(2);
}

// A LaTeX resume: convert to the markdown dialect the gates read, then gate that file.
if (/\.tex$/i.test(md)) {
  if (!existsSync(md)) { console.error(`check-resume: ${md} not found`); process.exit(2); }
  const dir = outDir || join('output', jd ? basename(jd).replace(/\.md$/i, '') : basename(md).replace(/\.tex$/i, ''));
  mkdirSync(dir, { recursive: true });
  const converted = join(dir, basename(md).replace(/\.tex$/i, '.md'));
  try {
    writeFileSync(converted, latexResumeToMarkdown(readFileSync(md, 'utf8'), { mode: 'lint' }));
  } catch (e) {
    console.error(`check-resume: could not convert ${md}: ${e.message}`);
    process.exit(2);
  }
  console.log(`LaTeX source ${md} converted to ${converted}; gating that file.`);
  md = converted;
}

const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;

// Step 0 — the Phase 0-1 requirements matrix (anti "lossy-parse / real-strength-left-on-floor" gate).
// Looks for requirements-matrix.md next to the tailored resume; needs the JD to check completeness.
// If the JD is passed but the matrix file is absent, audit-requirements.mjs exits 1 (no matrix, no render).
const matrixPath = join(dirname(md), 'requirements-matrix.md');
const step0 = jd
  ? { name: '0. requirements matrix (JD coverage + HARD resolution)', cmd: `node audit-requirements.mjs ${q(matrixPath)} ${q(jd)}`, hard: true }
  : { name: '0. requirements matrix — SKIPPED (no JD passed; pass the JD to enforce coverage)', cmd: null, hard: false };

const steps = [
  step0,
  { name: '1. lint (mechanics: XYZ / verb-first / length)', cmd: `node lint-tailored-resume.mjs ${q(md)}`, hard: true },
  jd
    ? { name: '2. JD coverage (JD -> resume)', cmd: `node audit-jd-coverage.mjs ${q(md)} ${q(jd)}`, hard: true }
    : { name: '2. JD coverage — SKIPPED (no JD file passed)', cmd: null, hard: false },
  { name: '3. metric traceability (resume -> sources, honesty)', cmd: `node metric-traceability.mjs ${q(md)}`, hard: true },
  { name: '4. templating (cross-resume reuse / proof-shape / type variety)', cmd: `node lint-templating.mjs ${q(md)}`, hard: false },
  // Step 5 — pipeline-only (additive): unresolved [JD-RELEVANT] unused strengths block.
  // Present only with --strict AND a JD; otherwise omitted entirely (zero change to default runs).
  ...(strict && jd
    ? [{ name: '5. unused JD-relevant strengths (--strict)', cmd: `node unused-strengths.mjs ${q(md)} ${q(jd)} --strict`, hard: true }]
    : []),
  // Step 6 — pre-render page estimate (ADVISORY): trim-to-fit before the single render. Never blocks (it's an estimate).
  { name: '6. page estimate (pre-render fit)', cmd: `node estimate-pages.mjs ${q(md)}`, hard: false },
];

const results = [];
let hardFail = false;
for (const s of steps) {
  console.log(`\n========== ${s.name} ==========`);
  if (!s.cmd) { results.push({ name: s.name, status: 'skip' }); continue; }
  try {
    execSync(s.cmd, { stdio: 'inherit' });
    results.push({ name: s.name, status: 'pass' });
  } catch {
    results.push({ name: s.name, status: s.hard ? 'FAIL' : 'advisory-flag' });
    if (s.hard) hardFail = true;
  }
}

console.log('\n================ SUMMARY ================');
for (const r of results) {
  const mark = r.status === 'pass' ? '✅' : r.status === 'FAIL' ? '❌' : r.status === 'skip' ? '➖' : '⚠️ ';
  console.log(`  ${mark} ${r.name} — ${r.status}`);
}
console.log(hardFail ? '\n❌ One or more HARD gates failed — fix before render.' : '\n✅ All hard gates pass. (Review any ⚠️ advisory items before render.)');
process.exit(hardFail ? 1 : 0);
