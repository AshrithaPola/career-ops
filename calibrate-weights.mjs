#!/usr/bin/env node

/**
 * calibrate-weights.mjs — Outcome-driven feedback on evaluation scoring.
 *
 * Reads data/applications.md + reports/, identifies roles with outcomes
 * (Rejected, Responded, Interview, Offer), and computes callback rate
 * per score bucket. If score >= 4.0 roles have a substantially lower
 * callback rate than expected, surface a DIFF-style suggestion for
 * modes/_profile.md — it does NOT auto-apply.
 *
 * Usage:
 *   node calibrate-weights.mjs
 *   node calibrate-weights.mjs --json
 *
 * Output:
 *   - Per-bucket callback rate table
 *   - Archetype-level signal
 *   - Suggested weight/threshold adjustments (human review required)
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APPS_PATH = resolve(getCareerOpsRoot(), 'data/applications.md');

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

function parseScore(s) {
  const m = String(s).match(/([0-9]+\.?[0-9]*)/);
  return m ? Number(m[1]) : null;
}

async function readApps() {
  if (!existsSync(APPS_PATH)) return [];
  const raw = await readFile(APPS_PATH, 'utf-8');
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('|')) continue;
    if (/^\|\s*#\s*\|/.test(line)) continue; // header
    if (/^\|\s*-/.test(line)) continue; // separator
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 6) continue;
    const [num, date, company, role, score, status] = cells;
    if (!/^\d+$/.test(num)) continue;
    rows.push({
      num: Number(num),
      date,
      company,
      role,
      score: parseScore(score),
      status: (status || '').toLowerCase(),
    });
  }
  return rows;
}

function bucketize(score) {
  if (score == null) return 'unknown';
  if (score >= 4.5) return '4.5+';
  if (score >= 4.0) return '4.0-4.4';
  if (score >= 3.5) return '3.5-3.9';
  if (score >= 3.0) return '3.0-3.4';
  return '<3.0';
}

function callbackBucket(apps) {
  const buckets = {};
  for (const a of apps) {
    const b = bucketize(a.score);
    if (!buckets[b]) buckets[b] = { total: 0, responded: 0, interview: 0, offer: 0, rejected: 0, applied_only: 0, evaluated_only: 0 };
    const x = buckets[b];
    x.total++;
    if (a.status === 'offer') x.offer++;
    else if (a.status === 'interview') x.interview++;
    else if (a.status === 'responded') x.responded++;
    else if (a.status === 'rejected') x.rejected++;
    else if (a.status === 'applied') x.applied_only++;
    else if (a.status === 'evaluated') x.evaluated_only++;
  }
  for (const b of Object.values(buckets)) {
    const reachable = b.total - b.evaluated_only; // only count apps that were actually submitted
    b.reachable = reachable;
    b.callback = reachable ? ((b.responded + b.interview + b.offer) / reachable) : null;
    b.reject_rate = reachable ? (b.rejected / reachable) : null;
  }
  return buckets;
}

function suggest(buckets) {
  const lines = [];
  const hi = buckets['4.5+'];
  const mid = buckets['4.0-4.4'];
  const lo = buckets['3.5-3.9'];

  // Low absolute volume — no signal.
  const totalReachable = Object.values(buckets).reduce((s, b) => s + (b.reachable || 0), 0);
  if (totalReachable < 10) {
    lines.push(`- Not enough applied roles for calibration (${totalReachable} reachable). Need 10+ applied roles with outcomes.`);
    return lines;
  }

  if (hi && hi.reachable >= 5 && hi.callback != null && hi.callback < 0.15) {
    lines.push(`- **Possible over-scoring at 4.5+.** ${hi.reachable} applied, callback rate ${(hi.callback*100).toFixed(0)}%. Consider: tighten "North Star alignment" weight in modes/_profile.md, or add stricter red-flag logic for company-stage mismatches.`);
  }
  if (mid && mid.reachable >= 5 && mid.callback != null && lo && lo.reachable >= 5 && lo.callback != null) {
    if (mid.callback <= lo.callback) {
      lines.push(`- **Score-callback inversion.** 4.0-4.4 callback (${(mid.callback*100).toFixed(0)}%) ≤ 3.5-3.9 callback (${(lo.callback*100).toFixed(0)}%). Signal: the 0.5 point separating them is noise. Consider collapsing to a single "worth applying" threshold at 3.7, or revisit Block B weighting.`);
    }
  }
  if (hi && hi.reject_rate != null && hi.reject_rate > 0.7) {
    lines.push(`- **High rejection rate at 4.5+** (${(hi.reject_rate*100).toFixed(0)}%). Root-cause candidates: comp mismatch (Block D), seniority mismatch (Block C), or clearance / visa gate that slipped past eligibility-check.mjs.`);
  }
  if (!lines.length) {
    lines.push(`- No strong miscalibration signal. Score-callback ordering looks rational across buckets.`);
  }
  return lines;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const apps = await readApps();
  const buckets = callbackBucket(apps);

  if (flags.json) {
    console.log(JSON.stringify({ total: apps.length, buckets, suggestions: suggest(buckets) }, null, 2));
    return;
  }

  console.log(`Calibration — ${apps.length} tracked applications\n`);
  console.log(`| Bucket    | Total | Applied | Responded | Interview | Offer | Rejected | Callback | Reject |`);
  console.log(`|-----------|-------|---------|-----------|-----------|-------|----------|----------|--------|`);
  for (const [b, x] of Object.entries(buckets).sort(([a],[b2]) => (a < b2 ? 1 : -1))) {
    const cb = x.callback == null ? '-' : `${(x.callback*100).toFixed(0)}%`;
    const rr = x.reject_rate == null ? '-' : `${(x.reject_rate*100).toFixed(0)}%`;
    console.log(`| ${b.padEnd(9)} | ${String(x.total).padStart(5)} | ${String(x.applied_only).padStart(7)} | ${String(x.responded).padStart(9)} | ${String(x.interview).padStart(9)} | ${String(x.offer).padStart(5)} | ${String(x.rejected).padStart(8)} | ${cb.padStart(8)} | ${rr.padStart(6)} |`);
  }
  console.log(`\n## Suggestions`);
  for (const s of suggest(buckets)) console.log(s);
  console.log(`\n_No changes applied. Review and edit modes/_profile.md manually if any suggestion resonates._`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
