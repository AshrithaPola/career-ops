#!/usr/bin/env node
/**
 * audit-jd-coverage.mjs — JD-fit coverage auditor (companion to lint-tailored-resume.mjs).
 *
 * Reads a JD text file + a tailored resume markdown, extracts security-relevant
 * multi-word phrases from the JD, and reports which are NOT covered in the resume.
 *
 * This catches the audit-class issues that the format linter can't see:
 *  - JD says "incident response" but Baltimore IR bullet was dropped
 *  - JD says "automated threat detection" but PwC SAST/DAST bullet doesn't mention it
 *  - JD says "threat intelligence" but Stryker SOC bullet was dropped in favor of AppSec variant
 *  - JD says "secure-by-default" / "paved path" / "supply chain" but no resume bullet weaves it in
 *
 * Usage:
 *   node audit-jd-coverage.mjs <tailored-resume.md> <jd-file.txt>
 *
 * Exit:
 *   0 = all critical phrases covered (or only minor gaps)
 *   1 = 3+ critical phrases missing
 *   2 = bad invocation
 */

import { readFileSync, existsSync } from 'fs';

const MD_FILE = process.argv[2];
const JD_FILE = process.argv[3];

if (!MD_FILE || !JD_FILE) {
  console.error('Usage: node audit-jd-coverage.mjs <tailored.md> <jd.txt>');
  process.exit(2);
}
if (!existsSync(MD_FILE) || !existsSync(JD_FILE)) {
  console.error(`File missing: ${!existsSync(MD_FILE) ? MD_FILE : JD_FILE}`);
  process.exit(2);
}

// Multi-word security phrases worth tracking. Each entry: pattern OR pattern with synonyms (any match counts as covered).
// Patterns are case-insensitive substring matches against the resume MD's stripped text.
const PHRASE_BANK = [
  // Core security domains
  { phrase: 'incident response', synonyms: ['incident response', 'IR', 'incidents investigated', 'incident detection'] },
  { phrase: 'incident management', synonyms: ['incident management', 'incident response', 'incident handling'] },
  { phrase: 'threat modeling', synonyms: ['threat modeling', 'threat-modeling'] },
  { phrase: 'threat intelligence', synonyms: ['threat intelligence', 'threat intel', 'threat-intel'] },
  { phrase: 'threat hunting', synonyms: ['threat hunting', 'threat-hunting'] },
  { phrase: 'vulnerability management', synonyms: ['vulnerability management', 'vuln management', 'vulnerability lifecycle'] },
  { phrase: 'vulnerability triage', synonyms: ['vulnerability triage', 'vuln triage', 'triaged'] },
  { phrase: 'penetration testing', synonyms: ['penetration test', 'pentest', 'pentests'] },
  { phrase: 'red team', synonyms: ['red team', 'red-team', 'red teaming'] },
  { phrase: 'forensics', synonyms: ['forensics', 'forensic analysis', 'host and network forensics'] },
  { phrase: 'IoC extraction', synonyms: ['IoC', 'IoCs', 'indicators of compromise'] },
  { phrase: 'log analysis', synonyms: ['log analysis', 'log review'] },
  { phrase: 'alert enrichment', synonyms: ['alert enrichment', 'alert routing', 'alerts'] },
  { phrase: 'attack surface', synonyms: ['attack surface', 'attack-surface'] },
  { phrase: 'adversary', synonyms: ['adversary', 'adversarial', 'attacker'] },

  // FDE / AI engineering
  { phrase: 'LLM', synonyms: ['LLM', 'large language model', 'generative AI', 'GenAI'] },
  { phrase: 'RAG', synonyms: ['RAG', 'retrieval-augmented', 'retrieval augmented'] },
  { phrase: 'agents', synonyms: ['agent', 'agentic', 'multi-agent'] },
  { phrase: 'evals', synonyms: ['evals', 'evaluation', 'LLM-as-judge'] },
  { phrase: 'prompt engineering', synonyms: ['prompt engineering', 'prompting', 'prompt design'] },
  { phrase: 'vector search', synonyms: ['vector', 'embeddings', 'semantic search'] },
  { phrase: 'APIs', synonyms: ['REST', 'API', 'GraphQL', 'webhook'] },
  { phrase: 'SQL', synonyms: ['SQL', 'PostgreSQL', 'Snowflake'] },
  { phrase: 'data pipelines', synonyms: ['pipeline', 'ETL', 'Airflow', 'Kafka', 'Spark'] },
  { phrase: 'customer-facing', synonyms: ['customer-facing', 'customer facing', 'client-facing', 'customers', 'stakeholders'] },
  { phrase: 'deployment', synonyms: ['deploy', 'production', 'go-live', 'rollout'] },
  { phrase: 'prototyping / POC', synonyms: ['prototype', 'proof of concept', 'POC', 'demo'] },
  { phrase: 'Databricks', synonyms: ['Databricks', 'Delta Lake', 'Unity Catalog'] },
  { phrase: 'ServiceNow', synonyms: ['ServiceNow'] },
  { phrase: 'Microsoft Copilot / Azure AI', synonyms: ['Copilot', 'Azure OpenAI', 'Azure AI', 'Copilot Studio'] },

  // AppSec / DevSecOps
  { phrase: 'secure code review', synonyms: ['secure code review', 'code review'] },
  { phrase: 'SAST', synonyms: ['SAST', 'static analysis', 'static application security'] },
  { phrase: 'DAST', synonyms: ['DAST', 'dynamic analysis', 'dynamic application security'] },
  { phrase: 'CI/CD', synonyms: ['CI/CD', 'continuous integration', 'continuous delivery'] },
  { phrase: 'SDLC', synonyms: ['SDLC', 'secure SDLC', 'software development lifecycle'] },
  { phrase: 'secure-by-default', synonyms: ['secure-by-default', 'secure by default'] },
  { phrase: 'paved path', synonyms: ['paved path', 'paved-path', 'paved road'] },
  { phrase: 'supply chain', synonyms: ['supply chain', 'supply-chain'] },
  { phrase: 'responsible disclosure', synonyms: ['responsible disclosure', 'coordinated disclosure', 'CVE submission'] },
  { phrase: 'CVE', synonyms: ['CVE', 'CVE-'] },

  // Identity / authentication
  { phrase: 'authentication', synonyms: ['authentication', 'authn', 'authN'] },
  { phrase: 'authorization', synonyms: ['authorization', 'authz', 'authZ'] },
  { phrase: 'OAuth', synonyms: ['OAuth', 'OIDC'] },
  { phrase: 'SSO', synonyms: ['SSO', 'single sign-on'] },
  { phrase: 'MFA', synonyms: ['MFA', '2FA', 'multi-factor', 'two-factor'] },
  { phrase: 'IAM', synonyms: ['IAM', 'identity and access'] },
  { phrase: 'session management', synonyms: ['session management', 'session'] },

  // Cloud / infra
  { phrase: 'AWS', synonyms: ['AWS'] },
  { phrase: 'GCP', synonyms: ['GCP', 'Google Cloud'] },
  { phrase: 'Azure', synonyms: ['Azure'] },
  { phrase: 'Kubernetes', synonyms: ['Kubernetes', 'K8s', 'container orchestration'] },
  { phrase: 'Docker', synonyms: ['Docker', 'container'] },
  { phrase: 'Infrastructure-as-Code', synonyms: ['IaC', 'infrastructure as code', 'infrastructure-as-code', 'CloudFormation', 'Terraform'] },

  // Compliance
  { phrase: 'SOC 2', synonyms: ['SOC 2', 'SOC2', 'SOC-2'] },
  { phrase: 'ISO 27001', synonyms: ['ISO 27001', 'ISO27001', 'ISO-27001'] },
  { phrase: 'NIST CSF', synonyms: ['NIST CSF', 'NIST-CSF', 'NIST'] },
  { phrase: 'CIS controls', synonyms: ['CIS controls', 'CIS-controls'] },
  { phrase: 'OWASP Top 10', synonyms: ['OWASP Top 10', 'OWASP'] },
  { phrase: 'MITRE ATT&CK', synonyms: ['MITRE ATT&CK', 'MITRE', 'ATT&CK'] },

  // AI / LLM
  { phrase: 'AI security', synonyms: ['AI security', 'LLM', 'AI-assisted', 'AI-driven', 'AI security challenges'] },
  { phrase: 'prompt injection', synonyms: ['prompt injection'] },
  { phrase: 'LLM red teaming', synonyms: ['LLM red team', 'LLM red-team', 'LLM red teaming'] },
  { phrase: 'AI-assisted code review', synonyms: ['AI-assisted code review', 'AI-assisted code', 'AI-assisted vulnerability'] },

  // Programming
  { phrase: 'Python', synonyms: ['Python'] },
  { phrase: 'Go', synonyms: ['Golang', '\\bGo\\b'] },
  { phrase: 'Ruby', synonyms: ['Ruby'] },
  { phrase: 'TypeScript', synonyms: ['TypeScript', 'TS'] },
  { phrase: 'Bash', synonyms: ['Bash', 'shell scripting'] },

  // Tooling
  { phrase: 'SIEM', synonyms: ['SIEM'] },
  { phrase: 'EDR', synonyms: ['EDR'] },
  { phrase: 'SOAR', synonyms: ['SOAR'] },
  { phrase: 'Burp Suite', synonyms: ['Burp', 'Burp Suite'] },
  { phrase: 'Nuclei', synonyms: ['Nuclei'] },
  { phrase: 'Tenable', synonyms: ['Tenable', 'Nessus'] },
  { phrase: 'bug bounty', synonyms: ['bug bounty', 'bug-bounty', 'HackerOne', 'Bugcrowd', 'Wordfence'] },
  { phrase: 'security logging', synonyms: ['security logging', 'logging platform'] },
  { phrase: 'automated threat detection', synonyms: ['automated threat detection', 'detection automation', 'automated detection'] },

  // Soft / collaboration must-haves (added 2026-06-10 — these are stated JD requirements that
  // carry no hero metric, so they get under-weighted and trimmed; this class was the Stripe
  // communication miss. Tracking them makes a dropped soft requirement fail the audit.)
  { phrase: 'communication', synonyms: ['communicat', 'conveying technical', 'clear communication', 'translating complex', 'briefed', 'translate technical'] },
  { phrase: 'stakeholder management', synonyms: ['stakeholder', 'stakeholders'] },
  { phrase: 'security researcher communication', synonyms: ['security researcher', 'with researchers', 'reporting pentester', 'researcher communication', 'follow up on'] },
  { phrase: 'cross-functional collaboration', synonyms: ['cross-functional', 'collaborat', 'partnering with', 'partner with', 'coordinate with', 'coordinating with'] },
  { phrase: 'security bridge', synonyms: ['security bridge', 'bridge between', 'liaison', 'bridge external'] },
  { phrase: 'mentoring / training', synonyms: ['mentor', 'training', 'trained', 'taught', 'security enablement', 'enablement'] },
  { phrase: 'drive to resolution', synonyms: ['to resolution', 'remediation coordination', 'drive remediation', 'through to resolution'] },
];

const md = readFileSync(MD_FILE, 'utf-8');
const jd = readFileSync(JD_FILE, 'utf-8');

const mdLower = md.toLowerCase();
const jdLower = jd.toLowerCase();

function jdMentions(phraseEntry) {
  return phraseEntry.synonyms.some(s => {
    const pattern = s.startsWith('\\b') ? new RegExp(s, 'i') : null;
    return pattern ? pattern.test(jd) : jdLower.includes(s.toLowerCase());
  });
}
function mdCovers(phraseEntry) {
  return phraseEntry.synonyms.some(s => {
    const pattern = s.startsWith('\\b') ? new RegExp(s, 'i') : null;
    return pattern ? pattern.test(md) : mdLower.includes(s.toLowerCase());
  });
}

const present = [];
const missing = [];

for (const entry of PHRASE_BANK) {
  if (jdMentions(entry)) {
    if (mdCovers(entry)) present.push(entry.phrase);
    else missing.push(entry.phrase);
  }
}

console.log(`📋 JD-coverage audit: ${MD_FILE} vs ${JD_FILE}`);
console.log(`   ✅ JD phrases covered in resume: ${present.length}`);
console.log(`   ❌ JD phrases NOT covered: ${missing.length}`);

if (missing.length > 0) {
  console.error('\nMissing phrases (JD mentions, resume does not):');
  missing.forEach(p => console.error(`  • "${p}"`));
  console.error('\nFor each missing phrase, decide:');
  console.error('  (a) weave into an existing bullet authentically (preferred), or');
  console.error('  (b) add a new bullet from a master cv.md variant that mentions it, or');
  console.error('  (c) ignore — phrase is not central to the JD\'s ask');
}

// Depth check: for high-impact phrases, warn if claim appears ONLY in Skills section, not in Experience or Projects
const HIGH_IMPACT = [
  'incident response', 'threat modeling', 'IAM', 'AWS', 'GCP', 'Azure',
  'Kubernetes', 'SOC 2', 'ISO 27001', 'NIST CSF', 'CIS controls',
  'automated threat detection', 'AI security', 'LLM red teaming', 'paved path',
  'secure-by-default', 'supply chain', 'OAuth', 'OIDC', 'SSO', 'MFA',
  'Python', 'Go', 'Ruby', 'TypeScript',
];

// Find SKILLS section start
const skillsHeaderIdx = md.indexOf('## SKILLS');
const educationHeaderIdx = md.indexOf('## EDUCATION');
const experienceStart = md.indexOf('## PROFESSIONAL EXPERIENCE');
const projectsStart = md.indexOf('## PROJECTS');

if (skillsHeaderIdx >= 0 && experienceStart >= 0) {
  const skillsSection = md.slice(skillsHeaderIdx, educationHeaderIdx >= 0 ? educationHeaderIdx : md.length);
  const expProjSection = md.slice(experienceStart, skillsHeaderIdx);

  const shallowClaims = [];
  for (const phrase of HIGH_IMPACT) {
    if (!jdLower.includes(phrase.toLowerCase())) continue; // JD doesn't mention; skip
    const skillsHit = skillsSection.toLowerCase().includes(phrase.toLowerCase());
    const expProjHit = expProjSection.toLowerCase().includes(phrase.toLowerCase());
    if (skillsHit && !expProjHit) shallowClaims.push(phrase);
  }
  if (shallowClaims.length > 0) {
    console.warn(`\n⚠️  Skills-only mentions (claimed in skills but no proof in Experience/Projects):`);
    shallowClaims.forEach(p => console.warn(`  • "${p}"`));
    console.warn('  → Consider weaving each into an Experience or Projects bullet authentically.');
    console.warn('  (This is informational; gate still passes if missing count < 3.)');
  }
}

// ── Advisory: JD DUTY present only in the SUMMARY, not in any Experience/SR/Project bullet ──
// Added 2026-06-29 (Batch 14 root cause). Mechanizes the recurring "covered via summary, not
// surfaced as a bullet" miss — Central Hudson's threat-emulation / detection-validation sat in
// the summary while the JD's CORE duty had no dedicated experience bullet, yet every gate passed.
// ADVISORY ONLY — console.warn, never touches the exit code, so no currently-passing resume can
// newly fail (zero risk). Uses its OWN duty-phrase list so the gate's PHRASE_BANK is untouched.
const DUTY_PHRASES = [
  { phrase: 'threat emulation / adversary emulation', synonyms: ['threat emulation', 'adversary emulation', 'emulating real attack', 'emulate adversar'] },
  { phrase: 'purple team', synonyms: ['purple team', 'purple-team'] },
  { phrase: 'detection validation / coverage', synonyms: ['detection validation', 'validate detection', 'validating detection', 'validate security detection', 'detection coverage'] },
  { phrase: 'threat modeling', synonyms: ['threat modeling', 'threat-modeling'] },
  { phrase: 'incident response', synonyms: ['incident response', 'incident handling'] },
  { phrase: 'penetration testing', synonyms: ['penetration test', 'pentest'] },
  { phrase: 'red team', synonyms: ['red team', 'red-team'] },
  { phrase: 'assumed breach / implant', synonyms: ['assumed breach', 'assume breach', 'pre-deployed implant', 'pre-positioned implant', 'post-foothold'] },
  { phrase: 'vulnerability management', synonyms: ['vulnerability management', 'vulnerability lifecycle'] },
  { phrase: 'secure code review', synonyms: ['secure code review', 'code review'] },
  { phrase: 'threat hunting', synonyms: ['threat hunting'] },
  { phrase: 'threat intelligence', synonyms: ['threat intelligence', 'threat intel'] },
  { phrase: 'detection engineering / rule tuning', synonyms: ['detection engineering', 'detection-rule', 'detection rule'] },
  { phrase: 'actionable reporting / remediation guidance', synonyms: ['actionable report', 'remediation guidance', 'prioritized remediation', 'actionable recommendation'] },
  { phrase: 'MITRE ATT&CK mapping', synonyms: ['att&ck techniques', 'mapped to mitre', 'map emulated', 'mapping emulated'] },
];
{
  const summaryStartIdx = md.indexOf('## PROFESSIONAL SUMMARY');
  if (summaryStartIdx >= 0) {
    const sEnd = md.indexOf('## ', summaryStartIdx + 3);
    const summarySec = md.slice(summaryStartIdx, sEnd > 0 ? sEnd : md.length).toLowerCase();
    const evStartCandidates = [md.indexOf('## SECURITY RESEARCH'), md.indexOf('## PROFESSIONAL EXPERIENCE'), md.indexOf('## PROJECTS')].filter(i => i >= 0);
    const evStart = evStartCandidates.length ? Math.min(...evStartCandidates) : -1;
    const evEnd = md.indexOf('## SKILLS');
    if (evStart >= 0) {
      const evidenceSec = md.slice(evStart, evEnd > evStart ? evEnd : md.length).toLowerCase();
      const summaryOnly = [];
      for (const entry of DUTY_PHRASES) {
        const jdAsks = entry.synonyms.some(s => jdLower.includes(s.toLowerCase()));
        if (!jdAsks) continue;
        const inSummary = entry.synonyms.some(s => summarySec.includes(s.toLowerCase()));
        const inEvidence = entry.synonyms.some(s => evidenceSec.includes(s.toLowerCase()));
        if (inSummary && !inEvidence) summaryOnly.push(entry.phrase);
      }
      if (summaryOnly.length > 0) {
        console.warn(`\n⚠️  Summary-only JD duties (in your summary + asked by the JD, but NOT in any Experience/SR/Project bullet):`);
        summaryOnly.forEach(p => console.warn(`  • "${p}" — surface it as a dedicated bullet in the most-recent role that genuinely does it (a JD CORE duty should LEAD a role, not sit only in the summary).`));
        console.warn('  (Advisory only — gate unaffected. This is the Central Hudson class: gate-pass != surfaced-as-a-bullet. Resolve, or leave if the duty is genuinely summary-appropriate.)');
      }
    }
  }
}

// Collected HARD failures from the ordering + Rule-2b checks (hardened 2026-07-14, user request).
// Each has a per-case opt-out so an honest exception is never blocked (zero-risk).
const hardExtra = [];

// ── HARD: headline-role FIRST BULLET must carry a JD-priority duty (ordering, worklist #2/#7, hardened 2026-07-14).
// The buried-red+purple-team miss passed every gate. For the MOST-RECENT role, if its FIRST bullet carries no
// JD-asked duty but a LATER bullet does, FAIL. Heuristic, so opt-out: <!-- coverage-ok: ordering <reason> -->.
{
  const orderingOptOut = /<!--\s*coverage-ok:\s*ordering\b/i.test(md);
  const expStartIdx = md.indexOf('## PROFESSIONAL EXPERIENCE');
  if (expStartIdx >= 0) {
    const ends = [md.indexOf('## PROJECTS'), md.indexOf('## SKILLS')].filter((i) => i > expStartIdx);
    const expSec = md.slice(expStartIdx, ends.length ? Math.min(...ends) : md.length);
    const roleMatch = expSec.match(/###\s+([^\n]+)\n([\s\S]*?)(?=\n###\s|\n##\s|$)/);
    if (roleMatch) {
      const roleName = roleMatch[1].slice(0, 50);
      const bullets = roleMatch[2].split('\n').filter((l) => l.trim().startsWith('- ')).map((l) => l.toLowerCase());
      if (bullets.length >= 2) {
        const jdDuties = DUTY_PHRASES.filter((e) => e.synonyms.some((s) => jdLower.includes(s.toLowerCase())));
        const dutiesIn = (b) => jdDuties.filter((e) => e.synonyms.some((s) => b.includes(s.toLowerCase()))).map((e) => e.phrase);
        const firstDuties = dutiesIn(bullets[0]);
        const laterDuties = [...new Set(bullets.slice(1).flatMap(dutiesIn))].filter((d) => !firstDuties.includes(d));
        if (firstDuties.length === 0 && laterDuties.length > 0) {
          const msg = `Ordering: the most-recent role ("${roleName}") leads with a bullet carrying NO JD-asked duty, while later bullets cover: ${laterDuties.join(', ')}. Lead the headline role with its most JD-weighted claim, or add <!-- coverage-ok: ordering <reason> -->.`;
          if (orderingOptOut) console.warn(`\n⚠️  ${msg} (opted out via coverage-ok)`);
          else hardExtra.push(msg);
        }
      }
    }
  }
}

// ── HARD: JD-ECHOED WEAK OPENER (Rule 2b, worklist #2, hardened 2026-07-14, user request). A bullet may NOT
// lead with the JD's OWN weak duty verb (conducted/assessed/participated/...) when the JD uses that verb — keep
// the JD NOUNS, lead with a STRONGER outcome verb. Note: this INTENTIONALLY overrides the 2026-06-03 verb-bank
// relaxation for the specific case of a JD-echoed process verb. Per-bullet opt-out (for the rare case where the
// process verb is the honest, accurate choice): <!-- lint-ignore: jd-verb --> on the line ABOVE the bullet.
{
  const JD_WEAK = ['conducted', 'assessed', 'participated', 'supported', 'assisted', 'helped', 'reviewed', 'performed'];
  const es = md.indexOf('## PROFESSIONAL EXPERIENCE');
  if (es >= 0) {
    const ends = [md.indexOf('## PROJECTS'), md.indexOf('## SKILLS')].filter((i) => i > es);
    const expLines = md.slice(es, ends.length ? Math.min(...ends) : md.length).split('\n');
    const echoed = [];
    for (let i = 0; i < expLines.length; i++) {
      const t = expLines[i].trim();
      if (!t.startsWith('- ')) continue;
      if (/<!--\s*lint-ignore:\s*jd-verb\b/i.test((expLines[i - 1] || '').trim())) continue; // opted out
      const w = t.replace(/^- /, '').replace(/\*/g, '').trim().split(/\s+/)[0]?.toLowerCase();
      if (w && JD_WEAK.includes(w) && jdLower.includes(w.replace(/ed$/, ''))) echoed.push(w);
    }
    if (echoed.length) {
      hardExtra.push(`JD-echoed weak opener(s) (${[...new Set(echoed)].join(', ')}): a bullet leads with the JD's own duty verb — keep the JD NOUNS but lead with a STRONGER outcome verb (opt-out: <!-- lint-ignore: jd-verb --> above the bullet).`);
    }
  }
}

// Years-claim audit (informational warning, doesn't fail gate).
// Per `feedback_summary_years_tailoring.md`: 5+ JD → tailor summary to "4+";
// 6-7+ JD → "4+" + cover-letter ack; 8+ JD → skip or stay "3+"; others → "3+" canonical.
// Hard cap at "4+" — never go higher regardless of JD ask.
const jdYearsMatches = [...jd.matchAll(/(\d+)\+?\s*(?:\+\s*)?years?\s+(?:of\s+)?(?:relevant\s+|professional\s+|industry\s+|hands[-\s]on\s+|total\s+)?experience/gi)];
const jdYearMin = jdYearsMatches.length > 0 ? Math.max(...jdYearsMatches.map(m => Number(m[1]))) : null;
// Find PROFESSIONAL SUMMARY section and look for "X+ years" claim
const summaryStart = md.indexOf('## PROFESSIONAL SUMMARY');
const summaryEnd = md.indexOf('## ', summaryStart + 1);

// Threshold: 3+ missing critical phrases = fail
if (missing.length >= 3 || hardExtra.length) {
  if (missing.length >= 3) console.error(`\n❌ FAIL: ${missing.length} JD phrases not covered. Address at least until <3 missing.`);
  for (const h of hardExtra) console.error(`\n❌ FAIL: ${h}`);
  process.exit(1);
}

console.log('\n✅ Coverage acceptable.');
process.exit(0);
