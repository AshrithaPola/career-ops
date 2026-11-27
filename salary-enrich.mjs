#!/usr/bin/env node

/**
 * salary-enrich.mjs — Enrich a role with external comp data.
 *
 * Pluggable sources. All live sources are stubbed with explicit TODO
 * comments — these require scraping / paid APIs that this project does
 * NOT want to ship by default. The local source (your own evaluations)
 * works out of the box.
 *
 * Usage:
 *   node salary-enrich.mjs --company "Anthropic" --role "Security Engineer" --location "remote-us"
 *   node salary-enrich.mjs --json ...
 *
 * Sources:
 *   - local: aggregate comp-in-JD from reports/ (always available)
 *   - levels: Levels.fyi API (stub — requires paid tier)
 *   - glassdoor: Glassdoor search (stub — ToS-sensitive scrape)
 *   - bls: US BLS OES by SOC code (stub — public data, needs mapping)
 *
 * Output:
 *   {
 *     company, role, location,
 *     target_from_profile: {low, high, walk_away},
 *     signals: [{source, low, high, median, notes}],
 *     verdict: "above-target" | "in-target" | "below-target" | "unknown"
 *   }
 */

import { readFile, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseFlags(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) { o[m[1]] = m[2]; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith('--')) { o[key] = next; i++; }
      else o[key] = true;
    }
  }
  return o;
}

async function loadTargets() {
  const path = resolve(getCareerOpsRoot(), 'config/profile.yml');
  if (!existsSync(path)) return null;
  const raw = await readFile(path, 'utf-8');
  const m = raw.match(/salary_targets:\s*\n([\s\S]*?)(?=^\S|\Z)/m);
  if (!m) return null;
  const body = m[1];
  const lowM = body.match(/low:\s*(\d+)/);
  const highM = body.match(/high:\s*(\d+)/);
  const walkM = body.match(/walk_away:\s*(\d+)/);
  return {
    low: lowM ? Number(lowM[1]) : null,
    high: highM ? Number(highM[1]) : null,
    walk_away: walkM ? Number(walkM[1]) : null,
  };
}

function extractSalaryFromText(text) {
  // Pull any $NNK-$NNK or $NNN,NNN-$NNN,NNN range.
  const rangeRe = /\$?([1-9]\d{2},?\d{3}|[1-9]\d{0,2}\s*k)\s*[-–—to]+\s*\$?([1-9]\d{2},?\d{3}|[1-9]\d{0,2}\s*k)/gi;
  const hits = [];
  let m;
  while ((m = rangeRe.exec(text))) {
    hits.push({ low: toNum(m[1]), high: toNum(m[2]) });
  }
  return hits;
}
function toNum(s) {
  const t = s.toLowerCase().replace(/[,\s$]/g, '');
  if (t.endsWith('k')) return Number(t.slice(0, -1)) * 1000;
  return Number(t);
}

async function localSignal({ company, role }) {
  const dir = resolve(getCareerOpsRoot(), 'reports');
  if (!existsSync(dir)) return null;
  const files = (await readdir(dir)).filter((f) => f.endsWith('.md'));
  const hits = [];
  for (const f of files) {
    const raw = await readFile(resolve(dir, f), 'utf-8');
    const matchesCo = company && raw.toLowerCase().includes(String(company).toLowerCase());
    const matchesRole = role && raw.toLowerCase().includes(String(role).toLowerCase());
    const score = (matchesCo ? 2 : 0) + (matchesRole ? 1 : 0);
    if (score < 1) continue;
    for (const r of extractSalaryFromText(raw)) {
      hits.push({ ...r, file: f, relevance: score });
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.relevance - a.relevance);
  const lows = hits.map((h) => h.low).filter(Boolean);
  const highs = hits.map((h) => h.high).filter(Boolean);
  const low = Math.min(...lows);
  const high = Math.max(...highs);
  const median = (low + high) / 2;
  return { source: 'local-reports', low, high, median, notes: `n=${hits.length} prior reports` };
}

function levelsStub() {
  // TODO: requires Levels.fyi paid API. Deferred until user provides a key.
  return null;
}
function glassdoorStub() {
  // TODO: scraping Glassdoor violates ToS. Skipped.
  return null;
}
function blsStub() {
  // TODO: BLS OES lookup by SOC code. Useful for security engineer (15-1212).
  // Offline data download would live at data/bls-oes.tsv.
  return null;
}

function verdict(targets, signals) {
  if (!targets || !signals.length) return 'unknown';
  const medians = signals.map((s) => s.median).filter(Boolean);
  if (!medians.length) return 'unknown';
  const avg = medians.reduce((a, b) => a + b, 0) / medians.length;
  if (targets.low && avg < targets.low) return 'below-target';
  if (targets.high && avg > targets.high) return 'above-target';
  return 'in-target';
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const targets = await loadTargets();
  const signals = [];

  const local = await localSignal({ company: flags.company, role: flags.role });
  if (local) signals.push(local);

  const levels = levelsStub(); if (levels) signals.push(levels);
  const gd = glassdoorStub(); if (gd) signals.push(gd);
  const bls = blsStub(); if (bls) signals.push(bls);

  const result = {
    company: flags.company || '',
    role: flags.role || '',
    location: flags.location || '',
    target_from_profile: targets,
    signals,
    verdict: verdict(targets, signals),
    stubs: ['levels', 'glassdoor', 'bls'].filter((k) => !signals.find((s) => s.source.startsWith(k))),
  };

  if (flags.json) { console.log(JSON.stringify(result, null, 2)); return; }
  console.log(`Salary enrichment for ${result.role || '(role)'} @ ${result.company || '(company)'}`);
  if (targets) console.log(`  Target: $${targets.low ?? '?'}–$${targets.high ?? '?'} (walk-away $${targets.walk_away ?? '?'})`);
  if (!signals.length) {
    console.log(`  No signals. Local reports have no overlapping comp data; other sources are stubbed.`);
  }
  for (const s of signals) {
    console.log(`  ${s.source}: $${s.low}–$${s.high} (median $${s.median}) — ${s.notes || ''}`);
  }
  console.log(`  Verdict: ${result.verdict}`);
  if (result.stubs.length) console.log(`  Stubbed sources: ${result.stubs.join(', ')}`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
