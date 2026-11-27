#!/usr/bin/env node

/**
 * velocity-check.mjs — Apps/week + callback-rate + burnout flag.
 *
 * If submission velocity is high but callback rate is low, the user is
 * in quantity mode instead of quality mode. This flags it before it
 * becomes weeks of wasted work.
 *
 * Usage:
 *   node velocity-check.mjs
 *   node velocity-check.mjs --weeks 4 --json
 *
 * Thresholds (tunable in config/profile.yml → velocity):
 *   velocity:
 *     max_apps_per_week: 10
 *     min_callback_rate_pct: 10
 *     burnout_window_weeks: 4
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DEFAULTS = {
  max_apps_per_week: 10,
  min_callback_rate_pct: 10,
  burnout_window_weeks: 4,
};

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

async function loadThresholds() {
  const path = resolve(getCareerOpsRoot(), 'config/profile.yml');
  if (!existsSync(path)) return { ...DEFAULTS };
  const raw = await readFile(path, 'utf-8');
  const m = raw.match(/velocity:\s*\n((?:\s{2}.*\n?)+)/);
  if (!m) return { ...DEFAULTS };
  const body = m[1];
  const out = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const mm = body.match(new RegExp(`\\s{2}${key}:\\s*(\\d+)`));
    if (mm) out[key] = Number(mm[1]);
  }
  return out;
}

async function readApps() {
  const p = resolve(getCareerOpsRoot(), 'data/applications.md');
  if (!existsSync(p)) return [];
  const raw = await readFile(p, 'utf-8');
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('|')) continue;
    if (/^\|[\s\-]*\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (!cells.length || !/^\d+$/.test(cells[0])) continue;
    rows.push({ num: Number(cells[0]), date: cells[1], status: (cells[5] || '').toLowerCase() });
  }
  return rows;
}

function weekKey(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  const onejan = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const windowWeeks = Number(flags.weeks || (await loadThresholds()).burnout_window_weeks);
  const thresholds = await loadThresholds();

  const since = new Date(Date.now() - windowWeeks * 7 * 86400000).toISOString().slice(0, 10);
  const all = await readApps();
  const recent = all.filter((r) => r.date >= since);

  const applied = recent.filter((r) => ['applied', 'responded', 'interview', 'offer', 'rejected'].includes(r.status));
  const responses = recent.filter((r) => ['responded', 'interview', 'offer'].includes(r.status));

  const weekCounts = {};
  for (const r of applied) {
    const k = weekKey(r.date);
    if (!k) continue;
    weekCounts[k] = (weekCounts[k] || 0) + 1;
  }
  const weeks = Object.keys(weekCounts).sort();
  const avgPerWeek = applied.length / Math.max(1, windowWeeks);
  const peakWeek = Math.max(0, ...Object.values(weekCounts));
  const callbackRate = applied.length ? (responses.length / applied.length) : null;

  const flagsRaised = [];
  if (avgPerWeek > thresholds.max_apps_per_week) {
    flagsRaised.push(`HIGH VOLUME: ${avgPerWeek.toFixed(1)} apps/wk avg (threshold ${thresholds.max_apps_per_week}). Slow down and retarget.`);
  }
  if (applied.length >= 10 && callbackRate != null && callbackRate * 100 < thresholds.min_callback_rate_pct) {
    flagsRaised.push(`LOW CALLBACK: ${(callbackRate*100).toFixed(0)}% over ${applied.length} apps (threshold ${thresholds.min_callback_rate_pct}%). Likely archetype/seniority mismatch — run \`node calibrate-weights.mjs\`.`);
  }
  if (peakWeek > thresholds.max_apps_per_week * 1.5) {
    flagsRaised.push(`BURST: peak week ${peakWeek} apps. Burnout risk — cap submissions and invest in fewer, better applications.`);
  }
  if (!flagsRaised.length) flagsRaised.push(`Within healthy velocity range.`);

  const out = {
    window_weeks: windowWeeks,
    since,
    applied: applied.length,
    responses: responses.length,
    callback_rate_pct: callbackRate != null ? Math.round(callbackRate * 100) : null,
    avg_per_week: Number(avgPerWeek.toFixed(1)),
    peak_week: peakWeek,
    weeks: weekCounts,
    thresholds,
    flags: flagsRaised,
  };

  if (flags.json) { console.log(JSON.stringify(out, null, 2)); return; }

  console.log(`Velocity — last ${windowWeeks} weeks (since ${since})\n`);
  console.log(`  Applied:        ${out.applied}`);
  console.log(`  Responses:      ${out.responses}`);
  console.log(`  Callback rate:  ${out.callback_rate_pct == null ? 'n/a' : out.callback_rate_pct + '%'}`);
  console.log(`  Avg per week:   ${out.avg_per_week}`);
  console.log(`  Peak week:      ${out.peak_week}`);
  console.log(`\n## Flags\n`);
  for (const f of out.flags) console.log(`- ${f}`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
