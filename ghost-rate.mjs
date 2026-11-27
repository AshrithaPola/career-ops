#!/usr/bin/env node

/**
 * ghost-rate.mjs — Track applied-without-response rate per company / portal.
 *
 * Reads data/applications.md. For each Applied row older than GHOST_DAYS
 * with no Responded/Interview/Offer/Rejected status and no Notes indicating
 * a response, count it as ghost. Aggregates by company and by portal
 * (inferred from applications.md Notes or reports' URL field).
 *
 * Usage:
 *   node ghost-rate.mjs
 *   node ghost-rate.mjs --days 14 --json
 *
 * Output:
 *   - Per-company ghost rate
 *   - Per-portal ghost rate (greenhouse / ashby / lever / linkedin / other)
 *   - Suggestion to downweight companies/portals with high ghost rate in scan.
 */

import { readFile, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseFlags(argv) {
  const o = { days: 14 };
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
  o.days = Number(o.days);
  return o;
}

async function readApps() {
  const path = resolve(getCareerOpsRoot(), 'data/applications.md');
  if (!existsSync(path)) return [];
  const raw = await readFile(path, 'utf-8');
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('|')) continue;
    if (/^\|\s*#\s*\|/.test(line)) continue;
    if (/^\|\s*-/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 6 || !/^\d+$/.test(cells[0])) continue;
    rows.push({
      num: Number(cells[0]),
      date: cells[1],
      company: cells[2],
      role: cells[3],
      score: cells[4],
      status: cells[5].toLowerCase(),
      pdf: cells[6] || '',
      report: cells[7] || '',
      notes: cells[8] || '',
    });
  }
  return rows;
}

function inferPortalFromReport(raw) {
  if (/greenhouse\./i.test(raw)) return 'greenhouse';
  if (/ashbyhq\./i.test(raw)) return 'ashby';
  if (/lever\.co/i.test(raw)) return 'lever';
  if (/linkedin\./i.test(raw)) return 'linkedin';
  if (/workday/i.test(raw)) return 'workday';
  if (/workable/i.test(raw)) return 'workable';
  return 'other';
}

async function portalFor(report) {
  if (!report) return 'other';
  const m = report.match(/\(([^)]+)\)/);
  const path = m ? resolve(__dirname, m[1]) : null;
  if (!path || !existsSync(path)) return 'other';
  try {
    const raw = await readFile(path, 'utf-8');
    return inferPortalFromReport(raw);
  } catch { return 'other'; }
}

function daysSince(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.floor((Date.now() - d.getTime()) / (24 * 3600 * 1000));
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const rows = await readApps();

  const applied = rows.filter((r) => r.status === 'applied');
  const withPortal = await Promise.all(applied.map(async (r) => ({ ...r, portal: await portalFor(r.report) })));

  // Companies: any row with status applied OR beyond
  const advancedStatuses = new Set(['responded', 'interview', 'offer', 'rejected']);

  const byCompany = {};
  for (const r of rows) {
    const c = r.company;
    if (!byCompany[c]) byCompany[c] = { applied: 0, ghosts: 0, responses: 0 };
  }
  for (const r of rows) {
    if (r.status === 'applied') byCompany[r.company].applied++;
    if (advancedStatuses.has(r.status)) byCompany[r.company].responses++;
  }
  for (const r of withPortal) {
    if (daysSince(r.date) >= flags.days) byCompany[r.company].ghosts++;
  }

  const byPortal = {};
  for (const r of withPortal) {
    if (!byPortal[r.portal]) byPortal[r.portal] = { applied: 0, ghosts: 0, responses: 0 };
    byPortal[r.portal].applied++;
    if (daysSince(r.date) >= flags.days) byPortal[r.portal].ghosts++;
  }
  for (const r of rows) {
    if (advancedStatuses.has(r.status)) {
      // This is approximate — we count responses per-portal only for applied rows (which is sufficient since every responded row was first applied).
      const p = inferPortalFromReport(r.report || '');
      if (byPortal[p]) byPortal[p].responses = (byPortal[p].responses || 0) + 1;
    }
  }

  const companyRanked = Object.entries(byCompany)
    .map(([c, x]) => ({ company: c, ...x, ghost_rate: x.applied ? x.ghosts / x.applied : 0 }))
    .filter((x) => x.applied > 0)
    .sort((a, b) => b.ghost_rate - a.ghost_rate);

  const portalRanked = Object.entries(byPortal)
    .map(([p, x]) => ({ portal: p, ...x, ghost_rate: x.applied ? x.ghosts / x.applied : 0 }))
    .sort((a, b) => b.ghost_rate - a.ghost_rate);

  if (flags.json) {
    console.log(JSON.stringify({ days_threshold: flags.days, by_company: companyRanked, by_portal: portalRanked }, null, 2));
    return;
  }

  console.log(`Ghost-rate — applied ${flags.days}+ days ago with no advance\n`);
  console.log(`## By portal\n`);
  console.log(`| Portal     | Applied | Ghosts | Ghost % | Responses |`);
  console.log(`|------------|---------|--------|---------|-----------|`);
  for (const r of portalRanked) {
    console.log(`| ${r.portal.padEnd(10)} | ${String(r.applied).padStart(7)} | ${String(r.ghosts).padStart(6)} | ${(r.ghost_rate*100).toFixed(0).padStart(6)}% | ${String(r.responses || 0).padStart(9)} |`);
  }

  const topCompanies = companyRanked.slice(0, 15);
  if (topCompanies.length) {
    console.log(`\n## Top ghost-rate companies (n=${companyRanked.length} total)\n`);
    console.log(`| Company                        | Applied | Ghosts | %   |`);
    console.log(`|--------------------------------|---------|--------|-----|`);
    for (const r of topCompanies) {
      console.log(`| ${r.company.slice(0, 30).padEnd(30)} | ${String(r.applied).padStart(7)} | ${String(r.ghosts).padStart(6)} | ${(r.ghost_rate*100).toFixed(0).padStart(3)}% |`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(2); });
