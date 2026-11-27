#!/usr/bin/env node
/**
 * lint-templating.mjs — turns Muni's "is this generic / templated?" judgment into a mechanical catch.
 *
 * ADVISORY ONLY (always exits 0). Surfaces three template smells the honesty/format gates can't see:
 *   (A) CROSS-RESUME REUSE — a bullet near-identical to one in another tailored resume in output/.
 *       This is the "reads the same across every resume" problem: a strong bullet pasted instead of
 *       freshly composed per JD. Jaccard >= 0.62 on content words (excl. self).
 *   (B) PROOF-SHAPE MONOTONY — > 2 bullets in one role using the SAME Y-shape (e.g. "<verb> N+ ...").
 *       (Muni's Y-signal variety: rotate count / severity / capability / scope / CVE.)
 *   (C) ALL-FINDINGS ROLE — every bullet in a role is a finding ("Surfaced/Exploited/Chained ...") with
 *       no Builder/Assessment/Integration/Deliverable mix (Muni's bullet-type variety).
 *
 * It never writes or fabricates. Every flag is fixed by REFRAMING real content (or composing a sharper
 * bullet from cv.md), never by inventing facts. Run it BEFORE render; it is wired into check-resume.mjs.
 *
 * Usage: node lint-templating.mjs <tailored.md>
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const STOP = new Set(('a an the and or of to in for with by then across each into at on that this from as is are was '
  + 'via through then over under more most than not no out up off its their our his her them they we i you it')
  .split(' '));
const FINDING_VERBS = new Set(['surfaced', 'exploited', 'chained', 'discovered', 'achieved', 'bypassed', 'uncovered', 'escalated']);

const strip = (b) => b.replace(/<!--.*?-->/g, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
const words = (b) => strip(b).toLowerCase().replace(/[^a-z0-9+\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); };

function parse(file) {
  const roles = []; let section = '', role = null;
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('## ')) { section = line.slice(3).toUpperCase(); role = null; continue; }
    if (line.startsWith('### ')) { role = { name: line.slice(4).split('|')[0].trim(), section, bullets: [] }; roles.push(role); continue; }
    if (line.startsWith('- ') && role && /EXPERIENCE|PROJECT/.test(section)) role.bullets.push(strip(line.slice(2)));
  }
  return roles;
}

const target = process.argv[2];
if (!target) { console.error('Usage: node lint-templating.mjs <tailored.md>'); process.exit(2); }

console.log(`\n🎭 Templating check (ADVISORY) — ${target}`);
const roles = parse(target);
const myBullets = roles.flatMap((r) => r.bullets);
const flags = [];

// (A) cross-resume reuse
const others = [];
if (existsSync('output')) {
  for (const dir of readdirSync('output')) {
    const d = join('output', dir);
    let mds = [];
    try { mds = readdirSync(d).filter((f) => f.startsWith('tailored-') && f.endsWith('.md')); } catch { continue; }
    for (const f of mds) { const p = join(d, f); if (p === target || p === `./${target}`) continue; parse(p).forEach((r) => r.bullets.forEach((b) => others.push({ b, src: dir }))); }
  }
}
let reuse = 0;
for (const mb of myBullets) {
  const mw = words(mb);
  let best = { j: 0, src: '', b: '' };
  for (const o of others) { const j = jaccard(mw, words(o.b)); if (j > best.j) best = { j, src: o.src, b: o.b }; }
  if (best.j >= 0.62) { reuse++; if (reuse <= 5) flags.push(`  [REUSE ${(best.j * 100) | 0}%] vs ${best.src}: "${strip(mb).slice(0, 70)}..."`); }
}
if (reuse) flags.unshift(`(A) CROSS-RESUME REUSE: ${reuse} bullet(s) near-identical to other resumes — compose fresh per JD or differentiate:`);

// (B) proof-shape monotony + (C) all-findings, per role
for (const r of roles) {
  if (r.bullets.length < 3) continue;
  const countOpeners = r.bullets.filter((b) => /^\w+\s+\d+\+?\b/.test(strip(b))).length;
  if (countOpeners > 2) flags.push(`(B) PROOF-SHAPE MONOTONY [${r.name}]: ${countOpeners} bullets open "<verb> N+ ..." — rotate Y-signal (severity / capability / scope / CVE).`);
  const findings = r.bullets.filter((b) => FINDING_VERBS.has(strip(b).toLowerCase().split(/\s+/)[0])).length;
  if (r.section.includes('EXPERIENCE') && findings === r.bullets.length) flags.push(`(C) ALL-FINDINGS ROLE [${r.name}]: every bullet is a finding — add a Builder/Assessment/Integration/Deliverable bullet.`);
}

if (!flags.length) { console.log('   ✓ No template smells (no cross-resume reuse, varied proof shapes, mixed bullet types).'); process.exit(0); }
console.log('   ⚠️  ' + flags.length + ' template smell(s) — advisory, fix by reframing REAL content (never fabricate):');
flags.forEach((f) => console.log('   ' + f));
process.exit(1); // advisory signal — wired NON-HARD in check-resume.mjs (surfaces a warning, never blocks)
