#!/usr/bin/env node
/**
 * match-bullets.mjs — JD composition workbench (read-only, decision-support).
 *
 * NOT a relevance "scorer" (keyword counting can't measure relevance — that's judgment). This is a
 * COMPOSITION AID: for a given JD, it lays out your cv.md bullets grouped by the JD's themes, so the
 * raw material to SELECT / COMBINE / MIX-MATCH from is visible in one place — instead of recalling it
 * under load. Complements unused-strengths.mjs (capability-level cv->resume) and audit-jd-coverage.mjs
 * (resume->JD): this one is bullet-level cv->JD, to support composition BEFORE drafting.
 *
 * It only SURFACES candidates. It never writes a bullet, never auto-combines (honest composition —
 * same-engagement, implies-nothing-false, fact-binding — is judgment). Any bullet you compose from
 * these still runs the full gate stack (XYZ, priority, lint, audit, fact-binding). Always exits 0.
 *
 * Matching is whole-word against a curated SECURITY vocabulary (no generic-token noise). Heuristic by
 * design — a missed synonym is fine; the goal is to surface the obvious building blocks, not score them.
 *
 * Usage:
 *   node match-bullets.mjs <jd.md>                      # JD theme -> your cv.md bullets that provide it
 *   node match-bullets.mjs <jd.md> <tailored-resume.md> # also mark which candidate bullets are already used
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { FDE_VOCAB } from './vocab.mjs';
import { getCareerOpsRoot } from './path-resolver.mjs';
const CV = path.join(getCareerOpsRoot(), 'cv.md');

// Curated security vocabulary (multi-word first). Whole-word matched. Expand as the domain grows —
// this is the signal set; generic English words are deliberately excluded.
const VOCAB = [
  // appsec / web / api
  'application security','secure code review','source-to-sink','threat modeling','secure design','software architecture',
  'security architecture','secure sdlc','ci/cd','sast','dast','sca','authentication bypass','broken access control',
  'broken function level authorization','idor','sql injection','sqli','xss','stored xss','rce','xxe','ssti','csrf','injection',
  'owasp top 10','owasp api security','owasp asvs','owasp wstg','api security','input validation','file upload','postmessage',
  'secrets management','hardcoded','cryptography','crypto','tls','oauth','oidc','sso','mfa','jwt','session','secure-by-default',
  // ai / llm
  'prompt injection','jailbreak','llm','rag','agentic','adversarial','denial-of-wallet','model','mitre atlas','data exfiltration',
  'ai security','ml','red team','red-team','adversarial ml',
  // offensive / pentest
  'penetration testing','pentest','active directory','ntlm relay','ad cs','certipy','kerberoasting','privilege escalation',
  'lateral movement','post-exploitation','c2','cobalt strike','metasploit','bloodhound','mimikatz','responder','wireless',
  'eaphammer','evil twin','social engineering','phishing','exploit','adversary emulation','assumed breach','purple team',
  // vuln mgmt / research / disclosure
  'vulnerability management','vulnerability triage','triage','reproduce','root cause','cvss','cwe','cve','coordinated disclosure',
  'bug bounty','hackerone','bugcrowd','wordfence','remediation','sbom','supply chain','compliance','soc 2','iso 27001','pci',
  // detection / ir / cloud
  'siem','edr','incident response','threat hunting','threat intelligence','forensics','malware analysis','reverse engineering',
  'mitre att&ck','detection','aws','gcp','azure','kubernetes','docker','iam','least privilege','zero trust','cloud misconfiguration',
  'audit logging','data protection','phi','pii',
  // tooling / lang / soft
  'burp suite','semgrep','sonarqube','snyk','checkmarx','nessus','nmap','sqlmap','codeql','python','bash','powershell','java',
  'automation','tooling','mentoring','training','stakeholder','communication','reporting','vectr',
];

function wholeWord(hay, kw) {
  const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + esc + '([^a-z0-9]|$)', 'i').test(hay);
}

function parseRoles(md) {
  const roles = []; let cur = null;
  for (const ln of md.split('\n')) {
    const h = ln.match(/^#{3,4}\s+(.*)/);
    if (h) { cur = { title: h[1].trim(), bullets: [] }; roles.push(cur); continue; }
    const b = ln.match(/^\s*-\s+(.*)/);
    if (b && cur && !/^<!--/.test(ln.trim())) cur.bullets.push(b[1].replace(/<!--.*?-->/g, '').replace(/\*\*/g, '').trim());
  }
  return roles.filter(r => r.bullets.length);
}

const args = process.argv.slice(2);
if (!args[0] || !fs.existsSync(args[0])) { console.error('Usage: node match-bullets.mjs <jd.md> [resume.md]'); process.exit(2); }
const jd = fs.readFileSync(args[0], 'utf8').toLowerCase();
if (!fs.existsSync(CV)) { console.error(`cv.md not found at ${CV}. Add your CV there, then re-run.`); process.exit(1); }
const cv = fs.readFileSync(CV, 'utf8');
const resumeLow = args[1] && fs.existsSync(args[1]) ? fs.readFileSync(args[1], 'utf8').toLowerCase() : null;
const roles = parseRoles(cv);

// JD themes = curated vocab terms the JD actually uses
const themes = [...new Set([...FDE_VOCAB, ...VOCAB])].filter(v => wholeWord(jd, v));

console.log(`\nmatch-bullets — composition workbench: ${path.basename(args[0])}`);
console.log(`(surfaces cv.md building blocks per JD theme; SELECT/COMBINE by judgment — full gates still apply)\n`);
console.log(`JD themes detected (${themes.length}):`);

const usedNote = (bulletLow) => resumeLow ? (sim(bulletLow, resumeLow) ? ' [in resume]' : ' [UNUSED]') : '';
let uncovered = [];
for (const t of themes) {
  const hits = [];
  for (const r of roles) for (const b of r.bullets) if (wholeWord(b.toLowerCase(), t)) hits.push({ role: r.title.split('|')[0].trim(), b });
  if (!hits.length) { uncovered.push(t); continue; }
  console.log(`\n● ${t}  (${hits.length} cv.md bullet${hits.length>1?'s':''} provide it — pick/combine the best):`);
  for (const h of hits.slice(0, 4)) console.log(`    [${h.role}] ${h.b.slice(0, 88)}${usedNote(h.b.toLowerCase())}`);
}
console.log(`\n--- JD themes with NO cv.md bullet (capability gap -> familiarity tag or ASK; never fabricate): ---`);
console.log('  ' + (uncovered.length ? uncovered.join(', ') : '(none)'));
console.log('');

function sim(bulletLow, res) {
  const toks = [...new Set((bulletLow.match(/[a-z0-9-]{5,}/g) || []))].slice(0, 6);
  if (!toks.length) return false;
  return toks.filter(t => res.includes(t)).length / toks.length >= 0.6;
}
