#!/usr/bin/env node

/**
 * cluster-rejections.mjs — Multi-dimensional breakdown of rejections.
 *
 * Sibling to analyze-patterns.mjs (which emits a single-file JSON). This
 * script drills into rejections specifically, clustering them by:
 *   - archetype (from report Block A)
 *   - company stage (from report Block D / G, if available)
 *   - seniority mismatch (reported level vs candidate target)
 *   - remote policy
 *   - score bucket
 *
 * Usage:
 *   node cluster-rejections.mjs
 *   node cluster-rejections.mjs --json
 *   node cluster-rejections.mjs --min-cluster 3
 *
 * Only clusters with >= min-cluster rejections surface, to avoid noise.
 */

import { readFile, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseFlags(argv) {
  const o = { 'min-cluster': 2 };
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
  o['min-cluster'] = Number(o['min-cluster']);
  return o;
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
    rows.push({
      num: Number(cells[0]),
      date: cells[1],
      company: cells[2],
      role: cells[3],
      score: Number((cells[4] || '').match(/[0-9.]+/)?.[0] || 0),
      status: (cells[5] || '').toLowerCase(),
      report: cells[7] || '',
    });
  }
  return rows;
}

function scoreBucket(s) {
  if (s >= 4.5) return '4.5+';
  if (s >= 4.0) return '4.0-4.4';
  if (s >= 3.5) return '3.5-3.9';
  if (s >= 3.0) return '3.0-3.4';
  return '<3.0';
}

async function loadReport(reportField) {
  if (!reportField) return null;
  const m = reportField.match(/\(([^)]+)\)/);
  if (!m) return null;
  const path = resolve(__dirname, m[1]);
  if (!existsSync(path)) return null;
  try { return await readFile(path, 'utf-8'); } catch { return null; }
}

function extractArchetype(reportText) {
  if (!reportText) return 'unknown';
  const m = reportText.match(/\*\*Arquetipo:\*\*\s*([^\n]+)/i) || reportText.match(/\*\*Archetype:\*\*\s*([^\n]+)/i);
  return m ? m[1].trim().toLowerCase() : 'unknown';
}

function extractStage(reportText) {
  if (!reportText) return 'unknown';
  const text = reportText.toLowerCase();
  if (/series\s*a\b/.test(text)) return 'series-a';
  if (/series\s*b\b/.test(text)) return 'series-b';
  if (/series\s*c\b/.test(text)) return 'series-c';
  if (/\bseed\b/.test(text)) return 'seed';
  if (/public\s+company|publicly\s+traded|ipo'd/.test(text)) return 'public';
  if (/late\s+stage|growth\s+stage/.test(text)) return 'growth';
  return 'unknown';
}

function extractRemote(reportText) {
  if (!reportText) return 'unknown';
  const t = reportText.toLowerCase();
  if (/\bfully\s+remote\b/.test(t) || /\bremote-?first\b/.test(t)) return 'remote';
  if (/\bhybrid\b/.test(t)) return 'hybrid';
  if (/\bon-?site\b/.test(t) || /\bin-?office\b/.test(t)) return 'onsite';
  return 'unknown';
}

function extractSeniority(reportText) {
  if (!reportText) return 'unknown';
  const head = reportText.slice(0, 1000).toLowerCase();
  if (/\b(staff|principal|distinguished|fellow)\b/.test(head)) return 'staff+';
  if (/\bsenior\b/.test(head)) return 'senior';
  if (/\b(junior|entry|intern)\b/.test(head)) return 'junior';
  if (/\bmid-?level\b/.test(head)) return 'mid';
  return 'unknown';
}

function bump(map, key) { map[key] = (map[key] || 0) + 1; }

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const apps = await readApps();
  const rejected = apps.filter((r) => r.status === 'rejected');

  const byArchetype = {};
  const byStage = {};
  const bySeniority = {};
  const byRemote = {};
  const byScore = {};
  const byCompanySize = {}; // stage × remote compound

  for (const r of rejected) {
    const report = await loadReport(r.report);
    const arch = extractArchetype(report);
    const stage = extractStage(report);
    const remote = extractRemote(report);
    const seniority = extractSeniority(report);
    const bucket = scoreBucket(r.score);

    bump(byArchetype, arch);
    bump(byStage, stage);
    bump(bySeniority, seniority);
    bump(byRemote, remote);
    bump(byScore, bucket);
    bump(byCompanySize, `${stage} × ${remote}`);
  }

  const minCluster = flags['min-cluster'];
  const topClusters = (map) => Object.entries(map).filter(([, n]) => n >= minCluster).sort((a, b) => b[1] - a[1]);

  const out = {
    total_rejected: rejected.length,
    min_cluster: minCluster,
    by_archetype: Object.fromEntries(topClusters(byArchetype)),
    by_stage: Object.fromEntries(topClusters(byStage)),
    by_seniority: Object.fromEntries(topClusters(bySeniority)),
    by_remote: Object.fromEntries(topClusters(byRemote)),
    by_score_bucket: Object.fromEntries(topClusters(byScore)),
    by_stage_x_remote: Object.fromEntries(topClusters(byCompanySize)),
  };

  if (flags.json) { console.log(JSON.stringify(out, null, 2)); return; }

  console.log(`Rejection clustering — ${rejected.length} rejections (clusters with >= ${minCluster})\n`);
  const render = (title, map) => {
    if (!Object.keys(map).length) return;
    console.log(`## ${title}`);
    for (const [k, n] of Object.entries(map)) {
      const pct = rejected.length ? Math.round((n / rejected.length) * 100) : 0;
      console.log(`  ${String(n).padStart(3)}  (${String(pct).padStart(2)}%)  ${k}`);
    }
    console.log('');
  };
  render('By archetype', out.by_archetype);
  render('By company stage', out.by_stage);
  render('By seniority', out.by_seniority);
  render('By remote policy', out.by_remote);
  render('By score bucket', out.by_score_bucket);
  render('By stage × remote', out.by_stage_x_remote);

  console.log(`## Action\nAny cluster above 30% of rejections is a targeting signal — narrow the scan filter in portals.yml or update modes/_profile.md.`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
