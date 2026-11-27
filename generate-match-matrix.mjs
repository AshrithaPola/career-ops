#!/usr/bin/env node

/**
 * generate-match-matrix.mjs — Emit a JD-keyword → cv.md-bullet coverage report.
 *
 * Called during oferta mode. Writes reports/{num}-{slug}-matrix.md so CV gaps
 * are visible as a concrete artifact rather than buried inside the evaluator's
 * narrative.
 *
 * Usage:
 *   node generate-match-matrix.mjs --jd <jd.md> --report-num 042 --slug acme --date 2026-04-18
 *   node generate-match-matrix.mjs --jd - --report-num 042 --slug acme   (stdin)
 *
 * Output:
 *   reports/{num}-{slug}-{date}-matrix.md
 *
 * Algorithm (cheap keyword extraction — not a substitute for semantic match):
 *   1. Tokenize JD, drop stopwords, count occurrences.
 *   2. Keep top N keyphrases that look technical (proper-cased, ALLCAPS, hyphenated,
 *      or in a small curated security/tech vocabulary).
 *   3. For each keyword, search cv.md + article-digest.md (if exists) for
 *      occurrences and return the surrounding bullet.
 *   4. Classify: strong (exact-phrase match in a bullet), partial (token match),
 *      missing (no match).
 */

import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'you', 'your', 'our', 'we', 'this', 'that',
  'are', 'will', 'have', 'has', 'not', 'but', 'from', 'who', 'what', 'when',
  'where', 'why', 'how', 'all', 'any', 'each', 'also', 'into', 'more', 'their',
  'team', 'work', 'role', 'about', 'years', 'year', 'experience', 'strong',
  'including', 'such', 'other', 'based', 'using', 'across', 'through', 'over',
  'must', 'should', 'can', 'able', 'new', 'well', 'best', 'help', 'one', 'two',
  'plus', 'like', 'etc', 'been', 'being', 'make', 'made', 'please', 'within',
]);

// Curated security/tech vocabulary that we always want extracted if present.
const CURATED = new Set([
  'sast', 'dast', 'iast', 'sca', 'sbom', 'cicd', 'ci/cd', 'owasp', 'mitre',
  'att&ck', 'nist', 'cis', 'pci', 'hipaa', 'soc2', 'iso27001', 'fedramp',
  'burp', 'zap', 'nuclei', 'semgrep', 'snyk', 'checkmarx', 'veracode',
  'aws', 'gcp', 'azure', 'iam', 'kms', 'vpc', 'k8s', 'kubernetes', 'terraform',
  'docker', 'lambda', 'splunk', 'sentinel', 'elk', 'nessus', 'crowdstrike',
  'llm', 'rag', 'mlops', 'pytorch', 'tensorflow', 'langchain', 'agentic',
  'red team', 'blue team', 'purple team', 'threat modeling', 'stride', 'dread',
  'incident response', 'soar', 'siem', 'edr', 'xdr', 'ids', 'ips', 'waf',
  'pentesting', 'pentest', 'penetration testing', 'vulnerability management',
  'secure sdlc', 'shift left', 'zero trust', 'rbac', 'abac', 'saml', 'oidc',
  'oauth', 'mfa', 'tls', 'mtls', 'csp', 'cors', 'csrf', 'xss', 'sqli', 'rce',
  'ssrf', 'xxe', 'idor', 'prompt injection', 'jailbreak', 'adversarial',
  'llm red teaming', 'python', 'bash', 'go', 'rust', 'typescript',
]);

function parseFlags(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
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

async function loadJd(flag) {
  if (!flag) {
    console.error('missing --jd <file|->');
    process.exit(2);
  }
  if (flag === '-') {
    return await new Promise((r) => {
      let d = '';
      process.stdin.on('data', (c) => { d += c; });
      process.stdin.on('end', () => r(d));
    });
  }
  return readFile(resolve(flag), 'utf-8');
}

async function loadCvBundle() {
  const paths = ['cv.md', 'article-digest.md'];
  const out = [];
  for (const rel of paths) {
    const p = resolve(__dirname, rel);
    if (!existsSync(p)) continue;
    const raw = await readFile(p, 'utf-8');
    out.push({ source: rel, raw });
  }
  return out;
}

function extractKeywords(jd, limit = 25) {
  const scored = new Map();
  // 1) curated phrases — always in if present
  for (const phrase of CURATED) {
    const re = new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const hits = (jd.match(re) || []).length;
    if (hits > 0) scored.set(phrase, (scored.get(phrase) || 0) + hits * 3 + 5);
  }
  // 2) multi-word capitalized phrases (heuristic for product/framework names)
  const capPhrases = jd.match(/\b(?:[A-Z][a-z0-9]+(?:[\s\-\/][A-Z][a-z0-9]+){1,3})\b/g) || [];
  for (const p of capPhrases) {
    const key = p.trim();
    if (key.split(/\s+/).every((w) => STOPWORDS.has(w.toLowerCase()))) continue;
    scored.set(key, (scored.get(key) || 0) + 2);
  }
  // 3) single uppercase tokens (acronyms)
  const caps = jd.match(/\b[A-Z]{2,}[A-Z0-9\/]*\b/g) || [];
  for (const c of caps) scored.set(c, (scored.get(c) || 0) + 2);
  // 4) backticked tokens (tools explicitly marked)
  const ticked = jd.match(/`([^`\n]{2,30})`/g) || [];
  for (const t of ticked) scored.set(t.slice(1, -1), (scored.get(t.slice(1, -1)) || 0) + 3);

  const ranked = [...scored.entries()]
    .filter(([k]) => !STOPWORDS.has(k.toLowerCase()) && k.length > 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
  return ranked;
}

function findBulletForKeyword(keyword, bundle) {
  const re = new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'i');
  const partial = new RegExp(`\\b${keyword.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');

  for (const { source, raw } of bundle) {
    const lines = raw.split('\n');
    for (const line of lines) {
      if (!line.trim().startsWith('-') && !line.trim().startsWith('*')) continue;
      if (re.test(line)) return { match: 'strong', bullet: line.trim(), source };
    }
  }
  for (const { source, raw } of bundle) {
    const lines = raw.split('\n');
    for (const line of lines) {
      if (!line.trim().startsWith('-') && !line.trim().startsWith('*')) continue;
      if (partial.test(line)) return { match: 'partial', bullet: line.trim(), source };
    }
  }
  return { match: 'missing', bullet: null, source: null };
}

function today() { return new Date().toISOString().slice(0, 10); }

function render({ company, role, keywords, matches, date, num, slug }) {
  const strongN = matches.filter((m) => m.match === 'strong').length;
  const partialN = matches.filter((m) => m.match === 'partial').length;
  const missingN = matches.filter((m) => m.match === 'missing').length;
  const total = matches.length || 1;
  const pct = Math.round((strongN + partialN * 0.5) / total * 100);

  const rows = matches.map(({ keyword, match, bullet, source }) => {
    const icon = match === 'strong' ? '✅' : match === 'partial' ? '◐' : '❌';
    const evidence = bullet ? `${bullet.replace(/\|/g, '\\|')} _(${source})_` : '_no evidence_';
    return `| ${icon} | \`${keyword.replace(/`/g, '')}\` | ${match} | ${evidence} |`;
  }).join('\n');

  return `# Match Matrix — ${company || slug} — ${role || 'role'}

**Report:** ${num || '-'}
**Date:** ${date}
**Coverage:** ${pct}% (${strongN} strong / ${partialN} partial / ${missingN} missing)
**Top ${keywords.length} JD keywords mapped to cv.md + article-digest.md.**

| | Keyword | Match | Evidence |
|-|---------|-------|----------|
${rows}

## Gaps to address

${matches.filter((m) => m.match === 'missing').map((m) => `- \`${m.keyword}\` — no bullet in cv.md covers this. Add a proof point or reformulate existing experience.`).join('\n') || '_none — strong coverage._'}

## Partial matches to strengthen

${matches.filter((m) => m.match === 'partial').map((m) => `- \`${m.keyword}\` — nearest bullet is _${m.bullet}_. Consider tightening vocabulary to the exact JD phrase.`).join('\n') || '_none._'}
`;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const jd = await loadJd(flags.jd);
  const bundle = await loadCvBundle();
  if (!bundle.length) {
    console.error('cv.md not found at project root');
    process.exit(2);
  }
  const keywords = extractKeywords(jd);
  const matches = keywords.map((keyword) => ({ keyword, ...findBulletForKeyword(keyword, bundle) }));

  const date = flags.date || today();
  const slug = flags.slug || 'role';
  const num = flags['report-num'] || '';
  const md = render({
    company: flags.company || '',
    role: flags.role || '',
    keywords,
    matches,
    date,
    num,
    slug,
  });

  const outPath = resolve(getCareerOpsRoot(), 'reports', `${num ? `${num}-` : ''}${slug}-${date}-matrix.md`);
  await writeFile(outPath, md, 'utf-8');
  console.log(`wrote ${outPath}`);
  console.log(JSON.stringify({
    outPath,
    coverage: Math.round(matches.filter((m) => m.match === 'strong').length / Math.max(1, matches.length) * 100),
    strong: matches.filter((m) => m.match === 'strong').length,
    partial: matches.filter((m) => m.match === 'partial').length,
    missing: matches.filter((m) => m.match === 'missing').length,
  }));
}

main().catch((e) => { console.error(e.message); process.exit(2); });
