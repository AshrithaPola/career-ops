#!/usr/bin/env node

/**
 * equity-modeler.mjs — Model 4-year TC for an offer with vesting + dilution.
 *
 * Usage:
 *   node equity-modeler.mjs \
 *     --base 150000 \
 *     --bonus 15 \
 *     --equity 200000 \
 *     --vesting 4-1-0  (4 years, 1-year cliff, monthly after) \
 *     --fmv 18 \
 *     --strike 3 \
 *     --dilution 10 \
 *     --growth 20 \
 *     --stage series-b \
 *     --json
 *
 * Flags:
 *   --base          annual base salary
 *   --bonus         target bonus % (default 0)
 *   --equity        total grant in USD (RSU: fair market value; options: FMV - strike × shares)
 *   --type          rsu | iso | nso (default rsu)
 *   --fmv           per-share FMV (for options only)
 *   --strike        per-share strike price (for options only)
 *   --shares        share count (alternative to --equity when provided with --fmv)
 *   --vesting       "years-cliff-schedule" e.g. 4-1-monthly (default 4-1-monthly)
 *   --dilution      % dilution per year (default 10)
 *   --growth        % FMV growth per year until exit (default 0)
 *   --stage         seed | series-a | b | c | growth | public (used for IPO probability)
 *   --tax-state     CA | NY | TX | WA | ... (default null, federal-only)
 *
 * Output: 4-year TC table with P10/P50/P90 scenarios, and walk-away check
 * against config/profile.yml salary_targets.walk_away.
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const STAGE_IPO_PROB = {
  seed: 0.05,
  'series-a': 0.10,
  'series-b': 0.20,
  'series-c': 0.35,
  growth: 0.55,
  public: 1.0,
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

async function loadWalkAway() {
  const p = resolve(getCareerOpsRoot(), 'config/profile.yml');
  if (!existsSync(p)) return null;
  const raw = await readFile(p, 'utf-8');
  const m = raw.match(/walk_away:\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

function computeVestingCurve({ totalEquity, years, cliffYears }) {
  // Return per-year vest values for years 1..years.
  const yearly = [];
  for (let y = 1; y <= years; y++) {
    if (y < cliffYears) { yearly.push(0); continue; }
    if (y === cliffYears) { yearly.push(totalEquity * cliffYears / years); continue; }
    yearly.push(totalEquity / years);
  }
  return yearly;
}

function scenarioMultiplier(growthPct, dilutionPct, ipoProb, scenario) {
  // scenario: 'p10' (bad), 'p50' (base), 'p90' (great)
  const g = 1 + (growthPct / 100);
  const d = 1 - (dilutionPct / 100);
  if (scenario === 'p10') return Math.pow(g * d, 1) * 0.3; // late-stage down round, 70% haircut
  if (scenario === 'p50') return Math.pow(g * d, 1) * ipoProb + (1 - ipoProb) * 0.4; // blended
  if (scenario === 'p90') return Math.pow(g, 1) * 1.5; // outperform
  return 1;
}

function model(opts) {
  const base = Number(opts.base || 0);
  const bonusPct = Number(opts.bonus || 0);
  let equity = Number(opts.equity || 0);
  const type = opts.type || 'rsu';
  if (!equity && opts.shares && opts.fmv) {
    const shares = Number(opts.shares);
    const fmv = Number(opts.fmv);
    const strike = Number(opts.strike || 0);
    equity = shares * Math.max(0, fmv - strike);
  }
  const vestingParts = (opts.vesting || '4-1-monthly').split('-');
  const years = Number(vestingParts[0] || 4);
  const cliff = Number(vestingParts[1] || 1);
  const dilution = Number(opts.dilution || 10);
  const growth = Number(opts.growth || 0);
  const stage = opts.stage || 'series-b';
  const ipoProb = STAGE_IPO_PROB[stage] ?? 0.2;

  const yearlyVest = computeVestingCurve({ totalEquity: equity, years, cliffYears: cliff });

  const rows = [];
  let cumCash = 0;
  let cumEquity = { p10: 0, p50: 0, p90: 0 };
  for (let y = 1; y <= years; y++) {
    const cash = base + (base * bonusPct / 100);
    cumCash += cash;
    const vested = yearlyVest[y - 1];
    const p10 = vested * scenarioMultiplier(growth, dilution, ipoProb, 'p10');
    const p50 = vested * scenarioMultiplier(growth, dilution, ipoProb, 'p50');
    const p90 = vested * scenarioMultiplier(growth, dilution, ipoProb, 'p90');
    cumEquity.p10 += p10;
    cumEquity.p50 += p50;
    cumEquity.p90 += p90;
    rows.push({
      year: y,
      cash,
      vested_nominal: Math.round(vested),
      vested_p10: Math.round(p10),
      vested_p50: Math.round(p50),
      vested_p90: Math.round(p90),
      tc_p50: Math.round(cash + p50),
    });
  }

  const summary = {
    four_year: {
      cash: Math.round(cumCash),
      equity_p10: Math.round(cumEquity.p10),
      equity_p50: Math.round(cumEquity.p50),
      equity_p90: Math.round(cumEquity.p90),
      tc_p10: Math.round(cumCash + cumEquity.p10),
      tc_p50: Math.round(cumCash + cumEquity.p50),
      tc_p90: Math.round(cumCash + cumEquity.p90),
    },
    avg_annual_p50: Math.round((cumCash + cumEquity.p50) / years),
    assumptions: { type, years, cliff, dilution, growth, stage, ipo_prob: ipoProb },
  };

  return { rows, summary };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (!flags.base) {
    console.error('--base is required');
    process.exit(2);
  }
  const walkAway = await loadWalkAway();
  const { rows, summary } = model(flags);
  const passesWalkAway = walkAway ? summary.avg_annual_p50 >= walkAway : null;

  if (flags.json) {
    console.log(JSON.stringify({ rows, summary, walk_away: walkAway, passes_walk_away: passesWalkAway }, null, 2));
    return;
  }

  console.log(`Equity model — base $${flags.base}, equity $${flags.equity || '(computed)'}, stage ${summary.assumptions.stage}\n`);
  console.log(`| Yr | Cash      | Vest (nom) | P10       | P50       | P90       | TC P50    |`);
  console.log(`|----|-----------|------------|-----------|-----------|-----------|-----------|`);
  for (const r of rows) {
    console.log(`| ${String(r.year).padStart(2)} | $${String(r.cash).padStart(8)} | $${String(r.vested_nominal).padStart(9)} | $${String(r.vested_p10).padStart(8)} | $${String(r.vested_p50).padStart(8)} | $${String(r.vested_p90).padStart(8)} | $${String(r.tc_p50).padStart(8)} |`);
  }
  console.log(`\n4-year TC:`);
  console.log(`  Cash:       $${summary.four_year.cash.toLocaleString()}`);
  console.log(`  Equity P10: $${summary.four_year.equity_p10.toLocaleString()}`);
  console.log(`  Equity P50: $${summary.four_year.equity_p50.toLocaleString()}`);
  console.log(`  Equity P90: $${summary.four_year.equity_p90.toLocaleString()}`);
  console.log(`  TC P50:     $${summary.four_year.tc_p50.toLocaleString()}  (avg $${summary.avg_annual_p50.toLocaleString()}/yr)`);
  if (walkAway != null) {
    console.log(`  Walk-away:  $${walkAway.toLocaleString()} — ${passesWalkAway ? 'PASS' : 'FAIL'}`);
  }
  console.log(`  Assumptions: ${JSON.stringify(summary.assumptions)}`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
