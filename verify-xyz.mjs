#!/usr/bin/env node

/**
 * verify-xyz.mjs — Check that resume bullets follow the XYZ format.
 *
 * XYZ = "Accomplished [X] as measured by [Y] by doing [Z]"
 *   X — strong past/present action verb + outcome
 *   Y — quantified measurement (%, count, time, $, users)
 *   Z — how (tool / method / process)
 *
 * Usage:
 *   node verify-xyz.mjs <resume.md>
 *   node verify-xyz.mjs <resume.md> --json
 *   cat resume.md | node verify-xyz.mjs -
 *
 * Heuristics per bullet:
 *   - Banned opener        → fail
 *   - Missing metric (Y)   → fail (no digit, %, $, or k/m suffix)
 *   - Missing verb (X)     → warn (bullet doesn't start with verb-shaped token)
 *   - Repeated opener      → warn (same first word twice in one section)
 *
 * Exit code 0 if all bullets pass, 1 if any fail, 2 on I/O error.
 */

import { readFile } from 'fs/promises';
import { resolve } from 'path';

const BANNED_OPENERS = new Set([
  'performed', 'conducted', 'ran', 'executed', 'tested',
  'assessed', 'reviewed', 'analyzed', 'identified', 'authored',
  'supported', 'worked', 'helped', 'assisted', 'participated',
  'collaborated', 'responsible', 'involved',
]);

const METRIC_RE = /(\d+[%kKmM+]?|\$\s?\d|\d+\s*(?:hours?|days?|weeks?|months?|years?|minutes?|seconds?|vulns?|bugs?|tickets?|assets?|endpoints?|users?|customers?|people|engineers?|releases?|deploys?|pipelines?|clients?|repos?|apps?|APIs?|services?))/i;

function parseFlags(argv) {
  const o = {};
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    if (a.startsWith('--')) { continue; }
    files.push(a);
  }
  return { ...o, files };
}

async function readInput(files) {
  if (files[0] === '-') {
    return await new Promise((r) => {
      let d = '';
      process.stdin.on('data', (c) => { d += c; });
      process.stdin.on('end', () => r(d));
    });
  }
  if (!files[0]) {
    console.error('usage: verify-xyz.mjs <resume.md|-> [--json]');
    process.exit(2);
  }
  return await readFile(resolve(files[0]), 'utf-8');
}

function extractSections(md) {
  // Group bullets by the most recent heading (## ...)
  const sections = [];
  let current = { heading: 'preamble', bullets: [] };
  for (const line of md.split('\n')) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      if (current.bullets.length) sections.push(current);
      current = { heading: h[1].trim(), bullets: [] };
      continue;
    }
    const b = line.match(/^\s*[-*]\s+(.+)$/);
    if (b) current.bullets.push(b[1].trim());
  }
  if (current.bullets.length) sections.push(current);
  return sections;
}

function firstWord(s) {
  const m = s.match(/^[*_`]*([A-Za-z][A-Za-z0-9'-]*)/);
  return m ? m[1].toLowerCase() : '';
}

function auditBullet(b, seenOpeners) {
  const issues = [];
  const opener = firstWord(b);
  if (!opener) {
    issues.push({ level: 'fail', code: 'no-verb', msg: 'Bullet does not start with a word' });
  } else {
    if (BANNED_OPENERS.has(opener)) {
      issues.push({ level: 'fail', code: 'banned-opener', msg: `Banned opener: "${opener}"` });
    }
    if (seenOpeners.has(opener)) {
      issues.push({ level: 'warn', code: 'repeat-opener', msg: `Repeated opener "${opener}" in same section` });
    } else {
      seenOpeners.add(opener);
    }
  }
  if (!METRIC_RE.test(b)) {
    issues.push({ level: 'fail', code: 'no-metric', msg: 'No quantified measurement (Y) — needs a number, %, or $' });
  }
  // Heuristic for Z: look for tool/method signal (by + something, using, with, via, through)
  if (!/\b(?:by|using|with|via|through|across|leveraging)\b/i.test(b)) {
    issues.push({ level: 'warn', code: 'no-action-how', msg: 'No "how" clause (Z) — consider "by / using / via"' });
  }
  return issues;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const raw = await readInput(flags.files);
  const sections = extractSections(raw);

  const results = [];
  for (const s of sections) {
    const seen = new Set();
    const bulletResults = s.bullets.map((b) => ({
      bullet: b,
      issues: auditBullet(b, seen),
    }));
    results.push({ heading: s.heading, bullets: bulletResults });
  }

  const flat = results.flatMap((s) => s.bullets.flatMap((b) => b.issues.map((i) => ({ section: s.heading, bullet: b.bullet, ...i }))));
  const fails = flat.filter((i) => i.level === 'fail');
  const warns = flat.filter((i) => i.level === 'warn');

  if (flags.json) {
    console.log(JSON.stringify({
      sections: results.length,
      bullets: results.reduce((n, s) => n + s.bullets.length, 0),
      fails: fails.length,
      warns: warns.length,
      issues: flat,
    }, null, 2));
    process.exit(fails.length ? 1 : 0);
  }

  let totalBullets = 0;
  for (const s of results) totalBullets += s.bullets.length;
  console.log(`XYZ verify — ${results.length} sections, ${totalBullets} bullets`);
  console.log(`  ${fails.length} fail · ${warns.length} warn\n`);

  for (const s of results) {
    const sectionIssues = s.bullets.some((b) => b.issues.length);
    if (!sectionIssues) continue;
    console.log(`## ${s.heading}`);
    for (const b of s.bullets) {
      if (!b.issues.length) continue;
      console.log(`  - ${b.bullet.slice(0, 100)}${b.bullet.length > 100 ? '…' : ''}`);
      for (const i of b.issues) {
        const icon = i.level === 'fail' ? 'X' : '!';
        console.log(`      [${icon}] ${i.code}: ${i.msg}`);
      }
    }
    console.log('');
  }

  if (!fails.length && !warns.length) console.log('All bullets pass XYZ format.');
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
