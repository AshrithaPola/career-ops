#!/usr/bin/env node
/**
 * unused-strengths.mjs — REVERSE coverage check (evidence -> resume).
 *
 * The lint + audit gates run JD -> resume (does the resume cover what the JD asks?).
 * This runs the OTHER direction: given the candidate's real capability inventory
 * (data/cv-capability-index.json, built only from genuine cv.md bullets), which
 * STRONG, role-relevant capabilities are NOT surfaced in this tailored resume's
 * Experience / Projects / Security-Research sections?
 *
 * WHY: the pull-only workflow (JD -> cv.md) structurally misses real strengths the
 * JD/aggregate file doesn't explicitly name (e.g. mobile/wireless pentest). This
 * makes the "unused-strengths sweep" a printed artifact instead of a memory note.
 *
 * ADVISORY ONLY — ALWAYS exits 0. It surfaces CANDIDATES to consider; it never
 * forces inclusion. Final inclusion still obeys honesty, JD-relevance, the 2-page
 * budget, and the keyword-redundancy ceiling. By construction it can only flag
 * capabilities that already have a real cv.md bullet, so it can never prompt
 * fabrication, and familiarity-only items are absent so they're never flagged.
 *
 * Usage:
 *   node unused-strengths.mjs <tailored.md> [<jd-or-aggregate.md>]
 *
 * With the optional JD/aggregate file, unused capabilities whose patterns also
 * appear in the JD are marked [JD-RELEVANT] — the highest-priority ones to pull in.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getCareerOpsRoot } from './path-resolver.mjs';

const rawArgs = process.argv.slice(2);
const strict = rawArgs.includes('--strict'); // pipeline mode: block on unresolved JD-relevant strengths
const [resumePath, jdPath] = rawArgs.filter((a) => !a.startsWith('--'));
if (!resumePath) {
  console.error('Usage: node unused-strengths.mjs <tailored.md> [<jd-or-aggregate.md>] [--strict]');
  process.exit(2); // usage error is a real error (exit 2); advisory run is 0; --strict may exit 1 on gaps
}

const INDEX_PATH = join(getCareerOpsRoot(), 'data', 'cv-capability-index.json');

function stripComments(s) {
  return s.replace(/<!--[\s\S]*?-->/g, ' ');
}

function sectionSlice(md, startHeaders, endHeader) {
  const lower = md.toLowerCase();
  let start = -1;
  for (const h of startHeaders) {
    const i = lower.indexOf(h.toLowerCase());
    if (i !== -1 && (start === -1 || i < start)) start = i;
  }
  if (start === -1) start = 0;
  const end = endHeader ? lower.indexOf(endHeader.toLowerCase(), start) : -1;
  return md.slice(start, end === -1 ? md.length : end);
}

let index;
try { index = JSON.parse(readFileSync(INDEX_PATH, 'utf8')); }
catch {
  console.log('unused-strengths: data/cv-capability-index.json not found. Build it with: node build-capability-index.mjs (then review it). Skipping (advisory).');
  process.exit(0);
}
const resume = readFileSync(resumePath, 'utf8');

// Evidence zone = SECURITY RESEARCH + EXPERIENCE + PROJECTS (NOT Summary, NOT Skills).
// A capability that appears only in Summary or Skills is NOT counted as surfaced —
// that is exactly the "skills-only keyword" anti-pattern this check exists to catch.
const evidenceZone = stripComments(
  sectionSlice(resume, ['## security research', '## professional experience'], '## skills')
).toLowerCase();

const jd = jdPath ? stripComments(readFileSync(jdPath, 'utf8')).toLowerCase() : null;

const matches = (text, patterns) => patterns.some((p) => new RegExp(p, 'i').test(text));

const used = [];
const unused = [];
for (const cap of index.capabilities) {
  const inResume = matches(evidenceZone, cap.patterns);
  if (inResume) { used.push(cap); continue; }
  const jdRelevant = jd ? matches(jd, cap.patterns) : null;
  unused.push({ ...cap, jdRelevant });
}

// Sort: JD-relevant first, then on-message before off-message.
unused.sort((a, b) => {
  if (jd && a.jdRelevant !== b.jdRelevant) return a.jdRelevant ? -1 : 1;
  const aoff = a.offMessageForRed ? 1 : 0;
  const boff = b.offMessageForRed ? 1 : 0;
  return aoff - boff;
});

// coverage-ok suppressions: an operator can justify a deliberate omission with
// `<!-- coverage-ok: <token> reason -->` in the resume (token = substring of the capability label/key).
const coverageOk = [...resume.matchAll(/<!--\s*coverage-ok:\s*([^\s>]+)/gi)].map((m) => m[1].trim().toLowerCase());
const isJustified = (c) => coverageOk.some((tok) => tok && (c.label.toLowerCase().includes(tok) || (c.key || '').toLowerCase().includes(tok)));

console.log(`\n🔁 Reverse-coverage (unused strengths) — ${resumePath}`);
console.log(`   Capabilities surfaced in Experience/Projects/SR: ${used.length}/${index.capabilities.length}`);

if (!unused.length) {
  console.log('   ✅ Every indexed capability is surfaced. Nothing left on the table.');
} else {
  console.log(`   ${unused.length} capability(ies) NOT surfaced in evidence sections:`);
  for (const c of unused) {
    const justified = c.jdRelevant && isJustified(c);
    const tag = c.jdRelevant ? (justified ? ' [JD-RELEVANT — coverage-ok]' : ' [JD-RELEVANT]') : (c.offMessageForRed ? ' (off-message for red — usually fine to skip)' : '');
    console.log(`     • ${c.label}${tag}`);
    console.log(`         cv.md evidence: ${c.evidence}`);
  }
  console.log('\n   ADVISORY: these are CANDIDATES, not a to-do. Pull one into Experience only if');
  console.log('   it is genuinely role-relevant and earns its slot (honesty + JD-fit + page budget +');
  console.log('   redundancy ceiling still govern). [JD-RELEVANT] items backed by a real bullet are the');
  console.log('   highest priority — leaving those out is the pull-only blind spot this check exists to catch.');
}

// --strict (pipeline mode): unresolved [JD-RELEVANT] strengths (not pulled in, not coverage-ok'd) BLOCK.
// Default (no --strict) stays ADVISORY and ALWAYS exits 0 — zero regression for the existing workflow.
if (strict) {
  const unresolved = unused.filter((c) => c.jdRelevant && !isJustified(c));
  if (unresolved.length) {
    console.log(`\n   ❌ STRICT: ${unresolved.length} JD-relevant strength(s) backed by a real bullet are NOT surfaced and NOT justified:`);
    unresolved.forEach((c) => console.log(`      • ${c.label} — pull it in, or add  <!-- coverage-ok: ${(c.key || c.label.split(' ')[0]).toLowerCase()} reason -->  to justify the omission`));
    process.exit(1);
  }
  console.log('\n   ✅ STRICT: every JD-relevant strength is surfaced or justified.');
}

process.exit(0); // advisory mode (no --strict) NEVER blocks render
