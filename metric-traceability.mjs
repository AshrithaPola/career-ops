#!/usr/bin/env node
/**
 * metric-traceability.mjs — REVERSE honesty check (resume -> master sources).
 *
 * Completes the bidirectional quality loop. The forward gates ask "does the resume
 * cover the JD?" (audit-jd-coverage) and "is my real strength surfaced?"
 * (unused-strengths). This asks the honesty question in the other direction:
 *   "Does every METRIC on the resume trace back to a real source?"
 *
 * The #1 fabrication risk (per memory) is invented numbers / CVE / CVSS. This catches
 * exactly those: every percentage, N+ count, decimal score, comma-count, and CVE/CWE id
 * in the resume must also appear in cv.md or the findings pools. Bare integers
 * (e.g. "4 frameworks", "3 lab sections", "16-stage") are intentionally NOT checked —
 * they have too many legitimate forms to verify token-wise without false positives.
 *
 * Sources of truth:
 *   - cv.md (canonical)
 *   - data/security-findings-pool.md (professional findings)
 *   - Wordfence MASTER-FINDINGS.md (bug-bounty findings; for CVE/CWE/CVSS scores)
 *
 * Exit 1 if any high-confidence metric is untraceable (HARD honesty gate).
 * Exit 0 if clean. Exit 2 on usage error.
 *
 * Usage: node metric-traceability.mjs <tailored.md>
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getCareerOpsRoot, getProfilePath } from './path-resolver.mjs';

const [resumePath] = process.argv.slice(2);
if (!resumePath) {
  console.error('Usage: node metric-traceability.mjs <tailored.md>');
  process.exit(2);
}

const SOURCES = [
  'cv.md',
  'config/profile.yml',
  'data/extra-sources.md', // optional: any extra fact file (project notes, findings); ignored if absent
];

const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ');

// High-confidence metric patterns (low false-positive). Bare integers excluded on purpose.
const PATTERNS = [
  /\d+(?:\.\d+)?%/g,          // 40%, 8.5%
  /\b\d[\d,]*\+/g,            // 5+, 20+, 1,000+
  /\b\d+\.\d+\b/g,            // 8.8, 3.1, 0.0, 1.0
  /\b\d{1,3}(?:,\d{3})+\b/g,  // 1,000
  /CVE-\d{4}-\d+/gi,          // CVE id
  /CWE-\d+/gi,                // CWE id
];

// A bare decimal right after a versioned technology name is a version, not a metric: "OAuth 2.0",
// "TLS 1.3", "Python 3.11", "HTTP/1.1", "GPT-4.1", "v1.2". Curated list on purpose: a generic "word before
// a decimal" skip would also let real scores through ("CVSS 9.8", "1.00 precision" stay checked).
const VERSIONED_NAME = /(?:\b(?:OAuth|OIDC|SAML|TLS|SSL|HTTPS?|IPv|Python|Java|PHP|Node(?:\.js)?|Ruby|Perl|Scala|Kotlin|Swift|\.NET|Spring(?:\s+Boot)?|Django|Flask|Rails|Angular|React|Vue|Kubernetes|Ubuntu|Debian|RHEL|CentOS|Windows|macOS|iOS|Android|PostgreSQL|Postgres|MySQL|Redis|Kafka|Spark|Hadoop|Terraform|Elasticsearch|OpenAPI|Swagger|JSON-RPC|gRPC|WCAG|PCI(?:[\s-]DSS)?|Web|GPT|Claude|Llama|Gemini|Mistral|Qwen|Sonnet|Opus|Haiku)[\s/-]*|\bv)$/i;
const DECIMAL = PATTERNS[2];

function extract(text) {
  const set = new Set();
  for (const re of PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (re === DECIMAL && VERSIONED_NAME.test(text.slice(Math.max(0, m.index - 30), m.index).replace(/\*\*/g, ''))) continue;
      set.add(m[0].replace(/,/g, '').toLowerCase());
    }
  }
  return set;
}

let src = '';
const loaded = [];
const missing = [];
for (const p of SOURCES) {
  const abs = p === 'config/profile.yml' ? getProfilePath() : join(getCareerOpsRoot(), p);
  if (existsSync(abs)) { src += '\n' + readFileSync(abs, 'utf8'); loaded.push(p); }
  else missing.push(p);
}
if (missing.includes('cv.md')) {
  console.error(`⚠️  cv.md not found at ${join(getCareerOpsRoot(), 'cv.md')}: every resume metric will read as untraceable until you add it.`);
}
const srcSet = extract(src);

const resumeRaw = strip(readFileSync(resumePath, 'utf8'));
const resumeSet = extract(resumeRaw);
const lines = resumeRaw.split('\n');

const untraceable = [...resumeSet].filter((n) => !srcSet.has(n));

// Pool-dependent metrics (CVE / CWE ids, CVSS-style decimal scores) live in the external
// Wordfence findings pool, which may be ABSENT in headless/batch/other-machine contexts.
// Always-verifiable metrics (%, N+ counts, comma-counts) live in in-repo sources (cv.md /
// data/security-findings-pool.md) that are ALWAYS present. So if the external pool is missing
// we must NOT hard-fail on pool-dependent metrics — that would block legitimate renders.
const poolMissing = missing.some((p) => /MASTER-FINDINGS/i.test(p));
const isPoolDependent = (m) => /^cve-/.test(m) || /^cwe-/.test(m) || /^\d+\.\d+$/.test(m);

const hardFails = untraceable.filter((m) => !(poolMissing && isPoolDependent(m)));
const unverifiable = untraceable.filter((m) => poolMissing && isPoolDependent(m));

function ctx(metric) {
  for (const ln of lines) {
    if (extract(ln).has(metric)) return ln.trim().replace(/\*\*/g, '').slice(0, 130);
  }
  return '(context not found)';
}

console.log(`\n🔒 Metric traceability (resume -> sources) — ${resumePath}`);
console.log(`   Sources loaded: ${loaded.length} (${loaded.map((p) => p.split('/').pop()).join(', ')})`);
if (missing.length) {
  console.log(`   ⚠️  Source(s) NOT found: ${missing.map((p) => p.split('/').pop()).join(', ')}`);
}
console.log(`   Metrics checked: ${resumeSet.size} | hard-fails: ${hardFails.length} | unverifiable (pool absent): ${unverifiable.length}`);

// ── COUNTED-NOUN BINDING (advisory, worklist #11, added 2026-07-13). The metric check above confirms a
// NUMBER exists in the sources; it does NOT confirm the number is tied to the SAME NOUN. This catches the
// recurring "20+ pentests" -> "20+ vulnerabilities" mis-binding (a real count paired with the wrong noun,
// which slips a pure number check). Conservative: a curated set of security counted-nouns + loose synonym
// matching, advisory only (never changes the exit code). Groups let "pentests"~"penetration tests" match.
{
  const NOUN_GROUPS = [
    ['test', 'pentest', 'penetration test', 'assessment'],
    ['vulnerabilit', 'vuln', 'flaw', 'finding', 'misconfigurat'],
    ['engagement', 'project'],
    ['system', 'host', 'server', 'workstation', 'endpoint', 'machine', 'subnet'],
    ['alert', 'incident'],
    ['stakeholder'],
    ['source', 'feed'],
    ['plugin', 'install'],
  ];
  const groupOf = (noun) => NOUN_GROUPS.find((g) => g.some((s) => noun.startsWith(s.slice(0, 4)) || noun.includes(s)));
  const PAIR = /\b(\d[\d,]*\+?)\s+(?:[a-z]+-?\s+){0,2}([a-z]{4,})/gi;
  const seen = new Set();
  const mism = [];
  for (const m of resumeRaw.matchAll(PAIR)) {
    const num = m[1].replace(/,/g, '');
    const noun = m[2].toLowerCase();
    const g = groupOf(noun);
    if (!g) continue;
    const key = num + ' ' + noun;
    if (seen.has(key)) continue;
    seen.add(key);
    const numEsc = num.replace(/\+/g, '\\+');
    const near = new RegExp(numEsc + '[^.\\n]{0,55}(' + g.map((s) => s.slice(0, 4)).join('|') + ')', 'i');
    if (!near.test(src)) mism.push(`${num} ${noun}`);
  }
  if (mism.length) {
    console.log('\n   ⚠️  COUNTED-NOUN binding (advisory): the number is real but sources do not pair it with this noun —');
    console.log('       verify the count is bound to the RIGHT noun (not "20+ pentests" rewritten as "20+ vulnerabilities"):');
    for (const p of mism) console.log(`     • "${p}"`);
  }
}

if (unverifiable.length) {
  console.log('\n   ⚠️  UNVERIFIABLE (CVE/CVSS/CWE — external findings pool not on this machine; NOT a failure):');
  for (const m of unverifiable) console.log(`     • ${m}  —  ${ctx(m)}`);
  console.log('   Re-run where the Wordfence pool is present to fully verify these.');
}

if (!hardFails.length) {
  console.log('\n   ✅ Every verifiable metric traces to a real source.');
  process.exit(0);
}

console.log('\n   ❌ UNTRACEABLE metrics (not found in cv.md or findings pools) — verify or fix:');
for (const m of hardFails) {
  console.log(`     • ${m}`);
  console.log(`         ${ctx(m)}`);
}
console.log('\n   A metric here is either (a) fabricated/typo -> fix it, or (b) genuinely real but not yet');
console.log('   in any source -> add it to cv.md / the findings pool first, then it will trace. Never ship');
console.log('   a number the sources cannot back (memory: new numbers are the #1 interview-discovery risk).');
process.exit(1);
