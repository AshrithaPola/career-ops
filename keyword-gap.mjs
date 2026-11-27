#!/usr/bin/env node

/**
 * keyword-gap.mjs — Cross-JD keyword frequency vs cv.md coverage.
 *
 * Scans the last N JDs (files in jds/ + report bodies in reports/) and ranks
 * keywords that appear frequently across JDs but are under-represented in
 * cv.md + article-digest.md. These are candidate CV additions.
 *
 * Usage:
 *   node keyword-gap.mjs                 # defaults to last 20 JDs
 *   node keyword-gap.mjs --last 40 --json
 *   node keyword-gap.mjs --archetype "AI Security"  (filter by report archetype header)
 *
 * Output:
 *   Ranked list of missing/weak keywords with frequency-across-JDs vs cv-occurrences.
 */

import { readFile, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const CURATED = [
  'sast', 'dast', 'iast', 'sca', 'sbom', 'ci/cd', 'owasp top 10', 'mitre att&ck',
  'nist', 'cis benchmarks', 'pci dss', 'hipaa', 'soc2', 'iso 27001', 'fedramp',
  'burp suite', 'nuclei', 'semgrep', 'snyk', 'checkmarx', 'veracode',
  'aws', 'gcp', 'azure', 'iam', 'kms', 'k8s', 'kubernetes', 'terraform',
  'docker', 'lambda', 'splunk', 'sentinel', 'elastic', 'nessus', 'crowdstrike',
  'llm', 'rag', 'mlops', 'pytorch', 'tensorflow', 'langchain', 'agentic',
  'red team', 'blue team', 'threat modeling', 'stride',
  'incident response', 'siem', 'soar', 'edr', 'xdr', 'ids', 'ips', 'waf',
  'penetration testing', 'vulnerability management', 'secure sdlc',
  'shift left', 'zero trust', 'rbac', 'abac', 'saml', 'oidc', 'oauth', 'mfa',
  'mtls', 'csp', 'xss', 'sqli', 'rce', 'ssrf', 'xxe', 'idor',
  'prompt injection', 'jailbreak', 'adversarial ml', 'llm red teaming',
  'python', 'bash', 'go', 'rust', 'typescript', 'fastapi', 'flask', 'django',
  'graphql', 'rest api', 'protobuf', 'grpc',
];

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

async function loadSources(last) {
  const sources = [];

  const jdsDir = resolve(getCareerOpsRoot(), 'jds');
  if (existsSync(jdsDir)) {
    const files = (await readdir(jdsDir)).filter((f) => /\.(md|txt)$/.test(f));
    for (const f of files) {
      const stat = await import('fs/promises').then((m) => m.stat(resolve(jdsDir, f)));
      sources.push({ path: resolve(jdsDir, f), mtime: stat.mtimeMs });
    }
  }

  const reportsDir = resolve(getCareerOpsRoot(), 'reports');
  if (existsSync(reportsDir)) {
    const files = (await readdir(reportsDir)).filter((f) => /^\d{3}-.+\.md$/.test(f) && !/-matrix\.md$/.test(f));
    for (const f of files) {
      const stat = await import('fs/promises').then((m) => m.stat(resolve(reportsDir, f)));
      sources.push({ path: resolve(reportsDir, f), mtime: stat.mtimeMs });
    }
  }

  sources.sort((a, b) => b.mtime - a.mtime);
  return sources.slice(0, last);
}

function countKeyword(keyword, text) {
  const re = new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'gi');
  return (text.match(re) || []).length;
}

async function loadText(path) {
  try { return await readFile(path, 'utf-8'); } catch { return ''; }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const last = Number(flags.last || 20);

  const sources = await loadSources(last);
  if (!sources.length) {
    console.error('no JDs or reports found in jds/ or reports/');
    process.exit(1);
  }

  const texts = await Promise.all(sources.map((s) => loadText(s.path)));

  const cvPath = resolve(getCareerOpsRoot(), 'cv.md');
  if (!existsSync(cvPath)) {
    console.error(`cv.md not found at ${cvPath}. Without it every keyword would read as a gap; add your CV, then re-run.`);
    process.exit(1);
  }
  const cvRaw = await loadText(cvPath);
  const digestRaw = await loadText(resolve(getCareerOpsRoot(), 'article-digest.md'));
  const corpus = (cvRaw + '\n' + digestRaw).toLowerCase();

  const rows = [];
  for (const kw of CURATED) {
    let jdsHit = 0;
    let jdsTotal = 0;
    for (const t of texts) {
      if (countKeyword(kw, t) > 0) jdsHit++;
      jdsTotal++;
    }
    const cvCount = countKeyword(kw, corpus);
    const demandPct = jdsTotal ? (jdsHit / jdsTotal) : 0;
    rows.push({ keyword: kw, jd_frequency: jdsHit, jd_demand_pct: Math.round(demandPct * 100), cv_count: cvCount });
  }

  // Rank: high JD demand + zero CV presence.
  rows.sort((a, b) => {
    const aScore = (a.cv_count === 0 ? 1000 : 0) + a.jd_frequency;
    const bScore = (b.cv_count === 0 ? 1000 : 0) + b.jd_frequency;
    return bScore - aScore;
  });

  if (flags.json) {
    console.log(JSON.stringify({ sources_scanned: sources.length, gaps: rows }, null, 2));
    return;
  }

  console.log(`Keyword gap — ${sources.length} most recent JDs/reports\n`);
  console.log(`| Keyword                        | JD freq | Demand | CV hits | Status |`);
  console.log(`|--------------------------------|---------|--------|---------|--------|`);
  for (const r of rows) {
    if (r.jd_frequency === 0 && r.cv_count > 0) continue; // uninteresting
    const status = r.cv_count === 0 && r.jd_frequency >= 3 ? 'MISSING' :
                   r.cv_count === 0 ? 'missing' :
                   r.cv_count < 2 && r.jd_frequency >= 5 ? 'thin' : 'ok';
    console.log(`| ${r.keyword.padEnd(30)} | ${String(r.jd_frequency).padStart(7)} | ${String(r.jd_demand_pct+'%').padStart(6)} | ${String(r.cv_count).padStart(7)} | ${status.padEnd(6)} |`);
  }

  const topMissing = rows.filter((r) => r.cv_count === 0 && r.jd_frequency >= 3).slice(0, 10);
  if (topMissing.length) {
    console.log(`\n## Top keywords to add to cv.md\n`);
    for (const r of topMissing) {
      console.log(`- \`${r.keyword}\` — in ${r.jd_frequency} of ${sources.length} recent JDs, zero in your CV. Either reformulate existing experience with this vocabulary or add a proof point.`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(2); });
