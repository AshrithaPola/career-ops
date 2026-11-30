#!/usr/bin/env node
/**
 * lint-tailored-resume.mjs — Deterministic linter for tailored resume markdown.
 *
 * Catches the failure modes I tend to introduce when generating under cognitive load:
 *  - Present-tense verbs as bullet starts ("Outputs", "Manages")
 *  - Bullets missing a measurable element (no count / CVSS / CWE / %)
 *  - Bullets that will render past 2 lines (~> 190 chars)
 *  - SECURITY RESEARCH bullets with 0 or 3+ bolds
 *  - Experience / project bullets with 0 bolds
 *  - Em-dashes (—) or en-dashes (–) anywhere
 *  - Roles in PROFESSIONAL EXPERIENCE not in reverse-chronological order
 *  - Professional summary outside 5-7 rendered lines
 *
 * Usage:
 *   node lint-tailored-resume.mjs <tailored.md>
 * Exit 0 = pass, 1 = lint failures, 2 = bad invocation.
 */

import { readFileSync } from 'fs';
import { GATES } from './resume-gates.mjs';

// Section-name aliases (case-insensitive). Every rule below is written against the canonical
// uppercase names; a resume may use any listed heading, e.g. a LaTeX resume's "Summary",
// "Experience", "Projects", "Technical Skills", "Education".
const SECTION_ALIASES = [
  [/^(professional\s+)?summary$/i, 'PROFESSIONAL SUMMARY'],
  [/^(professional\s+|work\s+)?experience$/i, 'PROFESSIONAL EXPERIENCE'],
  [/^projects?$/i, 'PROJECTS'],
  [/^(technical\s+)?skills(\s*(&|and)\s*certifications)?$/i, 'SKILLS & CERTIFICATIONS'],
  [/^education$/i, 'EDUCATION'],
  [/^security\s+research$/i, 'SECURITY RESEARCH'],
];
function canonicalSection(name) {
  const n = String(name).replace(/<!--.*?-->/g, '').trim();
  for (const [re, canon] of SECTION_ALIASES) if (re.test(n)) return canon;
  return n.toUpperCase();
}
// Style rules that config/resume-gates.json can downgrade to warnings. Honesty checks never use these.
const STYLE_FIRST_FIVE_HARD = GATES.first_five_words_metric !== false;   // measurable in the first 5 words
const STYLE_MIN_BOLDS = Number.isFinite(GATES.min_bolds_per_bullet) ? GATES.min_bolds_per_bullet : 1;
const STYLE_VERB_LIST_HARD = GATES.approved_verb_list_hard !== false;    // opener from the approved verb bank
const STYLE_MEASURABLE_HARD = GATES.measurable_required !== false;        // every bullet carries a number/scope
const STYLE_VERB_REPEAT_HARD = GATES.verb_repeat_hard !== false;          // no repeated opener within a block
import { join } from 'path';
import { getCareerOpsRoot } from './path-resolver.mjs';

const FILE = process.argv[2];
if (!FILE) {
  console.error('Usage: node lint-tailored-resume.mjs <tailored-resume.md>');
  process.exit(2);
}

// Approved past-tense bullet openers (anything not here fails lint).
// POLICY (user 2026-06-03, refined): the HARD gate excludes only verbs that are NEVER ok —
// aggressive/cliche/junk (defeated, crushed, smashed, destroyed, dominated, owned, pwned,
// obliterated, conquered) and present-tense (see BANNED_FIRST_WORDS). Neutral PROCESS verbs
// (ran, conducted, performed, reviewed, identified...) ARE allowed: forcing them into a
// "stronger" synonym can INFLATE/over-claim, and HONESTY outranks verb-strength. "Lead with
// strong outcome verbs" stays a JUDGMENT preference (modes/_tailoring_rules.md), NOT a gate.
const VALID_PAST_TENSE = new Set([
  'surfaced', 'exposed', 'traced', 'built', 'delivered', 'mapped', 'correlated',
  'validated', 'caught', 'produced', 'restored', 'chained',
  'uncovered', 'reduced', 'extracted', 'demonstrated', 'architected',
  'bypassed', 'integrated', 'evaluated', 'triaged', 'enforced', 'shipped',
  'developed', 'audited', 'prioritized', 'participated',
  'investigated', 'maintained', 'led', 'output',
  'generated', 'implemented', 'containerized', 'scored',
  'designed', 'orchestrated', 'streamlined', 'hardened', 'remediated', 'detected',
  'leveraged', 'extended', 'scaled', 'tuned', 'launched', 'operated', 'wrote',
  'documented', 'coordinated', 'collaborated', 'instrumented', 'discovered',
  'reported', 'mitigated', 'composed', 'drafted', 'reverse-engineered',
  'fingerprinted', 'profiled', 'crafted', 'gated', 'wired', 'curated', 'cataloged',
  'set', 'pulled', 'landed', 'completed', 'enabled', 'proved', 'spawned',
  'selected', 'rendered', 'automated', 'partnered', 'reduced', 'increased',
  'engineered', 'modeled', 'simulated', 'recovered', 'rebuilt', 'rewrote', 'reconstructed',
  'rolled-out', 'deployed', 'consolidated', 'merged', 'aligned', 'normalized',
  'parsed', 'ingested', 'piped', 'queued', 'scheduled', 'batched', 'parallelized',
  'piloted', 'prototyped', 'productionized', 'hand-rolled', 'open-sourced',
  'patched', 'forked', 'cloned', 'reconciled', 'cross-referenced', 'walked', 'researched', 'strengthened', 'monitored', 'provided',
  'stepped', 'unwrapped', 'inspected', 'instrumented', 'observed', 'queried',
  'fetched', 'gathered', 'aggregated', 'enriched', 'flagged', 'tagged', 'sorted',
  'ranked', 'filtered', 'paged', 'streamed', 'replayed', 'archived', 'snapshotted',
  'broke', 'broke-out', 'isolated', 'sandboxed', 'jailbroke', 'fuzzed', 'mutated',
  'differential-fuzzed', 'symbolicated', 'disassembled', 'decompiled', 'patched-up',
  'tracked', 'articulated', 'co-designed', 'taught', 'mentored', 'trained',
  'demonstrated', 'communicated', 'explained', 'presented', 'delivered',
  'facilitated', 'guided', 'advised', 'recommended', 'consulted', 'briefed',
  'translated', 'simplified', 'mapped-out', 'co-built', 'co-authored',
  'confirmed', 'forged', 'exploited', 'restored', 'chained',
  'hardened', 'remediated',
  'cut', 'drove', 'stored', 'replaced', 'spanned',
  // Neutral PROCESS verbs — ALLOWED (honesty outranks verb-strength; forcing a "stronger"
  // synonym can inflate). Preferring outcome verbs is judgment, not gated. (user 2026-06-03)
  'ran', 'conducted', 'performed', 'executed', 'tested', 'assessed', 'reviewed', 'analyzed', 'identified', 'authored',
]);

// Banned present-tense or weak starts.
const BANNED_FIRST_WORDS = new Set([
  'outputs', 'manages', 'generates', 'creates', 'analyzes', 'designs',
  'orchestrates', 'maintains', 'detects', 'reduces', 'integrates', 'maps',
  'works', 'helps', 'assists', 'is', 'am', 'a', 'the', 'responsible',
]);

// Passive-voice + vague-quantifier advisories (added 2026-06-08, borrowed from the shared
// verify-resume.mjs — the two phrasing checks worth keeping). WARNINGS, not hard gates:
// these are style/judgment, and the honesty-outranks-verb-strength policy says don't
// hard-block phrasing. Surface for review; judgment decides.
const PASSIVE_VOICE = /\b(?:was|were|been|being)\s+(?:\w+ed|built|written|made|found|chosen|taken|given|driven|run|shown|seen)\b/i;
const VAGUE_QUANTIFIER = /\b(?:multiple|several|various|numerous|a number of|a variety of|many)\b/i;
// Weak resume phrasing (advisory, added 2026-06-11). Curated to AVOID security-vocab collisions
// (no "leveraged", "dynamic", "robust", etc. — those have real security meaning). Each entry is a
// weak word/connective + the stronger replacement. WARNING-only: honesty/judgment outranks word-
// strength, so this never hard-blocks — it surfaces the upgrade for the writer/reviewer to take.
const WEAK_PHRASES = [
  [/\bletting\b/i, 'allowing … to / enabling (impact connective)'],
  [/\bhelp(?:s|ed|ing)?\b/i, 'name the specific action (built/automated/cut), not "helped"'],
  [/\butiliz(?:e|ed|es|ing)\b/i, 'used'],
  [/\bin order to\b/i, 'just "to"'],
  [/\bresponsible for\b/i, 'lead with the action + outcome, not "responsible for"'],
  [/\btasked with\b/i, 'lead with the action + outcome, not "tasked with"'],
  [/\bworked (?:on|to|with) (?=\w+ to\b)/i, 'state the outcome you delivered, not "worked to"'],
  [/\b(?:tried|attempted) to\b/i, 'state what you achieved, not what you attempted'],
];

// Filler / slot-less tails (advisory, added 2026-06-24). Phrases that typically fill NO
// completeness slot (What/Where/Mechanism/Impact/Proof) — verbose padding, not content. This
// ENFORCES the existing density rule ("filler fills no slot, remove it"); it is NOT a new rule.
// WARNING-only. HARD GUARD baked into the message (precedence ladder: Gate-1 verbatim > length):
// a hit is removable ONLY if it is genuine filler AND not JD-verbatim / a JD keyword. The bank is
// curated to UNIVERSAL filler that no JD lists as a must-have, so it cannot recreate the
// "communicate assessment outcomes" (JD-verbatim) regression. Sourced from filler removed in real batches.
const FILLER_PHRASES = [
  /\brisk-contextualized\b/i,
  /\bremediation to resolution\b/i,
  /\bto strengthen (?:overall )?(?:security )?posture\b/i,
  /\b(?:to improve|improving) future response(?:\s+efforts)?\b/i,
  /\bacross various environments\b/i,
];

// Patterns that count as a measurable element.
const MEASURABLE = [
  /\b\d+\+/,                          // 50+
  /\b\d+%/,                           // 30%
  /\bCVSS\s*\d/i,
  /\bCWE-\d+/i,
  /\bCVE-\d{4}-\d+/i,                 // CVE-2024-31266
  /\$\d+(\.\d+)?[KkMm]?\b/,           // $0.01, $50K, $1.5M
  /\b\d+\s*(weaknesses|exploits|chains|nonces|primitives|gadgets)/i,
  /\b\d+,\d{3,}/,                     // 1,800
  /\b\d+-(step|vector|stage|phase|line|part|layer|tier|gate|path|year|month|week|day|hour)/i,
  /\b\d+\s*\+?\s*(million|hours|min|sec|seconds|minutes|attempts|requests|alerts|engagements|tests|vulnerabilities|vulns|systems|workstations|integrations|servers|engagements|signals|APIs|stages|sites|installs|plugins|CVEs|years|yrs|variants|vectors|providers|protocols|formats|orders|pentests|exploitations|kill[\s\-]?chains|domains|tables|fields|gates|layers|forms|frameworks|standards|controls|rules|techniques|strategies|approaches|incidents|patterns|sources|sinks|injections|patches|fixes|advisories|reports|tickets|risks|signals|components|microservices|repos|repositories|pipelines|workflows|PRs|pull\s*requests|stakeholders)/i,
  // Same units, but allow up to 2 words between number and unit (e.g. "6 exploitation variants", "3 high-risk security domains")
  /\b\d+\s+(?:[\w\-]+\s+){1,2}(variants|vectors|providers|protocols|formats|stages|sinks|patches|fixes|engagements|tests|vulnerabilities|systems|integrations|kill[\s\-]?chains|gates|layers|forms|controls|rules|techniques|patterns|sources|incidents|paths|attempts|tools|services|domains|tables|fields|services|keys|tokens|sessions|signals|strategies|frameworks|scenarios|components|microservices|repos|repositories|pipelines|workflows|stakeholders)\b/i,
  /\b\d+(\.\d+)?\s*to\s*\d+(\.\d+)?/,  // 0.0 to 1.0
  /\b\d{3,}/,                         // 333,333 etc
  /\bOWASP\s+(Top\s+10|WSTG|API|ASVS|A0\d|A1\d)/i,    // OWASP Top 10 / A01-A10 — recognized scope
  /\bTop\s+\d+/i,                     // Top 10, Top 25
  // AI / backend engineering units (added for LaTeX resumes outside security research): a score with its
  // metric name, a latency/size with its unit, and counts of common engineering nouns.
  /\b\d+(\.\d+)?\s*(precision|recall|accuracy|F1|AUC|recall@\d+|points?)\b/i,
  /\b\d+(\.\d+)?\s*(ms|s|x|GB|TB|tokens\/s|req\/s)\b/,
  /\b\d+\s+(?:[\w\-]+\s+){0,2}(modules|users|records|conversations|documents|docs|articles|dashboards|models|agents|analysts|teams|offices|staff|calls|queries|questions|cases|configurations|servers|tools|services|APIs|engineers)\b/i,
  /\bMITRE\s+ATT&CK/i,                // MITRE ATT&CK is a scope/framework reference
  /\bNIST\s+CSF/i,
  /\bCIS\s+controls/i,
  /\bSOC\s*2/i,
  /\bISO\s*270\d{2}/i,
];

// RECALIBRATED 2026-06-11: measured against the ACTUAL render — Calibri 10pt (style-resume.py) on the
// A4 template (8.27" wide, 0.44"/0.38" margins → 7.45" usable). Empirically ~127 chars/line (verified
// by measuring real SR bullets with the Calibri font: 285ch=2.26 lines, 251ch=1.98). The old 95 ("TNR
// 10pt at 6.45\"") was wrong for the current font/page and made the linter perceive full 2-line bullets
// as thin AND hard-fail genuine 2.3-line bullets as "4 lines" — the root cause of the thin-SR-bullet bug.
const APPROX_CHARS_PER_LINE = 127;    // Calibri 10pt, 7.45" usable (measured)
const APPROX_SUMMARY_CHARS_PER_LINE = 127; // same font/width as body

// Skills-weight + bullet-duplicate advisory thresholds (added 2026-05-25).
// Both are WARNINGS, never hard gates: they surface a question for judgment.
// Anything that earns its place stays — these only flag likely bloat/redundancy.
const SKILLS_CAT_WARN = 11;           // >11 skill categories → flag (clean 2-pg resumes sit ≤11)
const DUP_THRESHOLD = 0.35;           // Jaccard overlap of distinctive bullet tokens (tuned
                                      // against the 57-resume corpus: 0.35 catches the systemic
                                      // GLI-pentest~PwC-vuln rephrase echo at ~0.38 with ~1
                                      // flag/affected file; 0.40 missed it, 0.50 caught nothing)
const DUP_MIN_SHARED = 4;             // AND at least this many shared distinctive tokens
// lint-ignore SUPPRESSION-RATIO gate (HARD, added 2026-07-13). The linter is a floor to CLEAR,
// not step over. When suppressions creep past this fraction of body bullets, the resume is being
// gamed: padding bullets that can't meet XYZ get silenced instead of strengthened or cut. This is
// the "resumes stopped feeling gold" root cause — enforced here in CODE (not a markdown rule that
// gets ignored). Calibrated so a genuine gold resume with a few legit metric-less finding/assessment
// bullets passes, but wholesale suppression fails. See modes/_tailoring_rules.md "lint-ignore DISCIPLINE".
const SUPPRESSION_RATIO_MAX = 0.25;   // >25% of body bullets carrying a lint-ignore → HARD fail
// Distinctive-token filter for near-duplicate detection: drop common English + ubiquitous
// resume/security filler (length ≥4 only reaches this set) so matches key on the specific
// nouns/tools/metrics that signal "same accomplishment rephrased," not generic vocabulary.
const DUP_STOP = new Set([
  'that','this','with','from','into','using','used','their','them','they','were','have','been',
  'will','also','more','most','such','only','both','each','across','over','under','within','when',
  'while','which','your','about','through','these','those','than','then','onto','upon','some','many',
  'various','multiple','including','include','includes','included','provide','provides','provided',
  'support','supporting','supported','helping','help','helped','work','working','workflow','enable',
  'enabling','enabled','ensure','ensuring','ensured','allow','allowing','allowed','team','teams',
  'company','companies','role','roles','level','levels','based','toward','towards','where','whose',
  'security','engineer','engineering','systems','system','process','processes','solution','solutions',
  'environment','environments','organization','stakeholders','cross','functional','across','overall',
]);

const text = readFileSync(FILE, 'utf-8');
const rawLines = text.split('\n');
// Markdown converted from a .tex resume (check-resume.mjs adds this marker). It renders from the .tex,
// where \texttt shows code, so template-resume.py's render-artifact rules (backticks) do not apply.
const FROM_LATEX = /<!--\s*source:\s*latex\b/i.test(text);

// Employer-name honesty whitelist (added 2026-06-08): every company named in the resume's
// PROFESSIONAL EXPERIENCE must trace to a ### header in cv.md. metric-traceability.mjs catches
// fabricated NUMBERS; this catches a fabricated EMPLOYER name. WARNING, not a gate — abbreviations
// and tailored names carry false-positive risk, so it surfaces for judgment. Matching is permissive
// (full cv.md header blob + auto-acronyms, e.g. "Gaming Laboratories International" -> "gli").
let cvHeaderBlob = '';
const cvAcronyms = new Set();
try {
  const cvHeaders = readFileSync(join(getCareerOpsRoot(), 'cv.md'), 'utf-8').split('\n')
    .filter(l => l.startsWith('### ')).map(l => l.slice(4).trim());
  cvHeaderBlob = cvHeaders.join(' | ').toLowerCase();
  for (const h of cvHeaders) {
    const name = (h.includes('|') ? h.split('|').pop() : h).trim();
    const caps = name.replace(/[(),.]/g, ' ').split(/\s+/).filter(w => w.length > 2 && /^[A-Z]/.test(w));
    if (caps.length >= 2) cvAcronyms.add(caps.map(w => w[0]).join('').toLowerCase());
  }
} catch { /* cv.md not readable — skip the employer honesty check */ }

const issues = [];
const warnings = [];
let section = '';
let block = '';                        // role title or finding title
let bulletsInBlock = 0;
let summaryAccumulator = '';
let inSummary = false;
const expRoleDates = [];               // chronological check
const allBullets = [];                 // {section, block, lineNum, stripped} for near-dup detection

function stripMarkdown(s) {
  return s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^- /, '').replace(/`([^`]+)`/g, '$1');
}

function approxLines(s, perLine = APPROX_CHARS_PER_LINE) {
  return Math.max(1, Math.ceil(stripMarkdown(s).length / perLine));
}

function parseRoleDate(line) {
  // Match "**Mon YYYY - Present**" or "**Mon YYYY - Mon YYYY**"
  const m = line.match(/^\*\*([A-Z][a-z]+) (\d{4})\s*-\s*(Present|[A-Z][a-z]+ \d{4})\*\*\s*$/);
  if (!m) return null;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const startKey = parseInt(m[2]) * 12 + months.indexOf(m[1]);
  // End-date key: "Present" beats any explicit month-year. Used as tiebreaker when starts match.
  let endKey;
  if (m[3] === 'Present') {
    endKey = 9999 * 12;
  } else {
    const em = m[3].match(/([A-Z][a-z]+) (\d{4})/);
    endKey = em ? parseInt(em[2]) * 12 + months.indexOf(em[1]) : 0;
  }
  return { startKey, endKey, raw: line.replace(/\*\*/g, '') };
}

// Track block bullet counts to enforce minimum-2-bullets-per-block rule (added 2026-05-05)
const blockBulletCounts = [];  // {section, block, lineNum, count}
let currentBlockEntry = null;

for (let i = 0; i < rawLines.length; i++) {
  const line = rawLines[i];
  const lineNum = i + 1;

  // Section header
  if (line.startsWith('## ')) {
    if (currentBlockEntry) blockBulletCounts.push(currentBlockEntry);
    currentBlockEntry = null;
    section = canonicalSection(line.slice(3));
    inSummary = (section === 'PROFESSIONAL SUMMARY');
    block = '';
    bulletsInBlock = 0;
    continue;
  }

  // Block header (role / project / finding)
  if (line.startsWith('### ')) {
    if (currentBlockEntry) blockBulletCounts.push(currentBlockEntry);
    block = line.slice(4).trim();
    bulletsInBlock = 0;
    inSummary = false;
    // Employer-name honesty check (PROFESSIONAL EXPERIENCE only). Company = text after the
    // last '|' in "### Role | Company" (or the whole header if no pipe).
    if (section === 'PROFESSIONAL EXPERIENCE' && cvHeaderBlob) {
      const company = (block.includes('|') ? block.split('|').pop() : block)
        .replace(/\(contract\)/i, '').trim();
      const norm = company.toLowerCase().replace(/,?\s*(?:llc|inc|ltd|corp|co)\.?$/i, '').trim();
      const tokens = norm.replace(/[(),.]/g, ' ').split(/\s+/).filter(w => w.length > 2);
      const inCv = norm && (cvHeaderBlob.includes(norm)
        || tokens.some(t => cvHeaderBlob.includes(t))
        || cvAcronyms.has(norm.replace(/[^a-z]/g, '')));
      if (!inCv) {
        const optOut = /<!--\s*lint-ignore:\s*employer\b/i.test((rawLines[lineNum - 2] || '').trim());
        const msg = `L${lineNum} [PROFESSIONAL EXPERIENCE > ${block}]: employer "${company}" not found in cv.md headers — verify it is a real employer (possible hallucination) or add it to cv.md first. Opt out with <!-- lint-ignore: employer --> above the role.`;
        (optOut ? warnings : issues).push(optOut ? msg + ' (opted out)' : msg);
      }
    }
    // Project-NAME honesty check (worklist #15, added 2026-07-13). Project = text BEFORE the first '|'
    // in "### Name | stack". Projects should keep their REAL names (never renamed — unlike title variants,
    // which cv.md legitimately carries). Advisory.
    if (section === 'PROJECTS' && cvHeaderBlob) {
      const projName = (block.includes('|') ? block.split('|')[0] : block).trim();
      const norm = projName.toLowerCase();
      const tokens = norm.replace(/[(),.]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
      const inCv = norm && (cvHeaderBlob.includes(norm) || tokens.some((t) => cvHeaderBlob.includes(t)));
      if (!inCv) {
        const optOut = /<!--\s*lint-ignore:\s*project-name\b/i.test((rawLines[lineNum - 2] || '').trim());
        const msg = `L${lineNum} [PROJECTS > ${block}]: project name "${projName}" not found in cv.md — projects keep their REAL names (never renamed). Verify or add to cv.md. Opt out with <!-- lint-ignore: project-name --> above the project.`;
        (optOut ? warnings : issues).push(optOut ? msg + ' (opted out)' : msg);
      }
    }
    // Only enforce min-2 in PROFESSIONAL EXPERIENCE, PROJECTS, SECURITY RESEARCH
    if (section === 'PROFESSIONAL EXPERIENCE' || section === 'PROJECTS' || section === 'SECURITY RESEARCH') {
      currentBlockEntry = { section, block, lineNum, count: 0 };
    } else {
      currentBlockEntry = null;
    }
    continue;
  }

  if (currentBlockEntry && line.startsWith('- ')) currentBlockEntry.count++;

  // Date line for a role
  if (section === 'PROFESSIONAL EXPERIENCE') {
    const parsed = parseRoleDate(line);
    if (parsed) expRoleDates.push({ ...parsed, role: block, line: lineNum });
  }

  // Summary text accumulation
  if (inSummary && line.trim() && !line.startsWith('#') && !line.startsWith('<!')) {
    summaryAccumulator += ' ' + line.trim();
  }

  // SKILLS section: enforce label-only bolding (no inner ** in skill values — they render as literal characters)
  if (section === 'SKILLS & CERTIFICATIONS' && line.startsWith('**') && !line.startsWith('## ')) {
    const m = line.match(/^(\*\*[^*]+:\*\*)(.*)$/);
    if (m) {
      const valueSegment = m[2];
      const innerBolds = (valueSegment.match(/\*\*[^*]+\*\*/g) || []).length;
      if (innerBolds > 0) {
        issues.push(`L${lineNum} [SKILLS & CERTIFICATIONS]: ${innerBolds} inner **bold** marker(s) inside skills value — these render as literal "**" characters because template-resume.py treats skills as label:value (only the label gets bolded). Strip inner ** from skill values.`);
      }
    }
  }

  // Bullet check
  if (line.startsWith('- ')) {
    bulletsInBlock++;
    const bulletText = line.slice(2);
    const stripped = stripMarkdown(bulletText);
    const firstWord = stripped.match(/^[A-Za-z][A-Za-z\-]*/)?.[0]?.toLowerCase() || '';

    // Skip checks for SKILLS & CERTIFICATIONS or EDUCATION (label-style content)
    if (section === 'SKILLS & CERTIFICATIONS' || section === 'EDUCATION') continue;

    // Collect this bullet for cross-bullet near-duplicate detection (runs after the loop).
    allBullets.push({ section, block, lineNum, stripped });

    // Honor lint-ignore on the previous line: <!-- lint-ignore: no-measurable, no-bolds, length -->
    const prevLine = (i > 0 ? rawLines[i - 1] : '').trim();
    const ignoreMatch = prevLine.match(/<!--\s*lint-ignore:\s*(.+?)\s*-->/);
    const ignored = ignoreMatch ? new Set(ignoreMatch[1].split(',').map(s => s.trim())) : new Set();

    // R1: present-tense banned
    if (BANNED_FIRST_WORDS.has(firstWord)) {
      issues.push(`L${lineNum} [${section} > ${block}]: starts with "${firstWord}" (banned/present-tense). Use past-tense verb.`);
    }

    // R2: opener must be in the approved strong-verb allowlist (HARD gate). The allowlist is
    // curated to EXCLUDE weak process verbs the rules ban (performed/conducted/ran/executed/
    // tested/assessed/reviewed/analyzed/identified/authored) and weak/aggressive ones (defeated
    // etc.) — so an unapproved opener fails here and forces a strong outcome verb.
    if (firstWord && !VALID_PAST_TENSE.has(firstWord) && !BANNED_FIRST_WORDS.has(firstWord)) {
      (STYLE_VERB_LIST_HARD ? issues : warnings).push(`L${lineNum} [${section}]: opener "${firstWord}" is not in the approved strong-verb bank. Lead with a strong past-tense outcome verb. Only extend the bank if "${firstWord}" is genuinely a strong, precise outcome verb — do NOT add weak/aggressive ones (defeated, crushed, owned, pwned, smashed, etc.).`);
    }

    // R3: measurable element check
    // Test the bold-stripped text too: "**3** modules" must read as "3 modules" for the number+unit patterns.
    const hasMeasurable = MEASURABLE.some(re => re.test(bulletText) || re.test(stripped));
    if (!hasMeasurable && !ignored.has('no-measurable')) {
      (STYLE_MEASURABLE_HARD ? issues : warnings).push(`L${lineNum} [${section} > ${block}]: no measurable element found (count / CVSS / CWE / % / scope). XYZ requires Y.`);
    }

    // R3b: XYZ impact-position — HARD GATE (promoted from warning 2026-05-31).
    // Google XYZ canon: "Accomplished [X] as measured by [Y] by doing [Z]" → measurable
    // must land in the first 5 words so the recruiter eye catches it on a mobile/PDF skim.
    // Coexists with JD-verbatim phrasing: lead with metric, plant verbatim phrase mid-bullet,
    // method trails. Opt-out via `<!-- lint-ignore: impact-position -->` for genuine edge cases
    // (proof-of-skill bullets where the only measurable is a scope phrase mid-sentence).
    if (hasMeasurable && !ignored.has('impact-position')) {
      const words = stripped.split(/\s+/).filter(w => w.length > 0);
      let impactWord = -1;
      for (let wi = 0; wi < words.length; wi++) {
        const sub = words.slice(0, wi + 1).join(' ');
        if (MEASURABLE.some(re => re.test(sub))) {
          impactWord = wi + 1;
          break;
        }
      }
      if (impactWord > 5) {
        (STYLE_FIRST_FIVE_HARD ? issues : warnings).push(`L${lineNum} [${section} > ${block}]: measurable lands at word ${impactWord} (XYZ requires first 5 words). Rewrite impact-first: lead with the number/scope, plant JD-verbatim phrase mid-bullet, method trails. Opt-out: <!-- lint-ignore: impact-position -->`);
      }
    }

    // R4: bullet length (chars → approx lines). LOOSENED 2026-06-11 per user: the old hard 2-line
    // cap was forcing strips — a full 2-line thought (~200 chars) rounded to 3 lines and FAILED,
    // so detail got cut to pass. User's actual spec: bullets run a FULL 1.5-2 lines by default and
    // may EXTEND to 3 when the point genuinely demands it and splitting would break continuity;
    // don't force/pad, but never strip detail to hit a cap. So: 3 lines = WARNING (judgment: is the
    // 3rd line earned, or should it split?), only 4+ lines HARD-FAILS (genuinely too long).
    const lines = approxLines(bulletText);
    if (lines >= 4 && !ignored.has('length')) {
      issues.push(`L${lineNum} [${section} > ${block}]: bullet renders to ~${lines} lines (${stripped.length} chars). Over 3 lines — split into a separate bullet, do NOT strip Z to fit.`);
    } else if (lines === 3 && stripped.length >= 340 && !ignored.has('length')) {
      // Only the HEAVY end of the 3-line band (>=340 of the 255-381 char window) — near the 4-line cap. The
      // lighter 3-liners are comfortably fine and were 24% of all bullets (alert-budget noise); tightened 2026-06-29.
      warnings.push(`L${lineNum} [${section} > ${block}]: bullet renders to a FULL ~3 lines (${stripped.length} chars, near the 4-line cap). Confirm the 3rd line is earned or split. Judgment call, not a hard gate. Never strip detail just to drop to 2.`);
    }

    // R4b: THICKNESS floor (HARD < 90, advisory 90-114; hardened 2026-07-14, user request). Enforces the
    // "write bullets to a FULL ~2 lines" rule. Two tiers so the hard gate only bites genuine stubs and the
    // gray zone stays a nudge: <90 chars ≈ a clear stub → FAIL (opt-out <!-- lint-ignore: thin -->); 90-114
    // chars = thin-ish → advisory. Skills/education excluded (they are not bullets).
    if ((section === 'PROFESSIONAL EXPERIENCE' || section === 'SECURITY RESEARCH' || section === 'PROJECTS')
        && !ignored.has('thin')) {
      if (stripped.length < 90) {
        issues.push(`L${lineNum} [${section} > ${block}]: THIN bullet (${stripped.length} chars) — a stub, well below the "full ~2 lines" target. Fill with the missing slot (mechanism / impact / scope) or merge with a related bullet; never pad with filler. Opt out with <!-- lint-ignore: thin --> if the short form is genuinely complete.`);
      } else if (stripped.length < 115) {
        warnings.push(`L${lineNum} [${section} > ${block}]: thin-ish bullet (${stripped.length} chars, ~${lines} line) — below the "full ~2 lines" target; consider adding mechanism/impact/scope. Judgment call — not a hard gate.`);
      }
    }

    // R5: bold count
    const bolds = (bulletText.match(/\*\*[^*]+\*\*/g) || []).length;
    if (section === 'SECURITY RESEARCH' && !ignored.has('no-bolds')) {
      if (bolds === 0) issues.push(`L${lineNum} [SR > ${block}]: 0 bolds. SR bullets need 1-2 bolds (CVSS+vuln class, CVE, chain length, attack class).`);
      if (bolds > 2) issues.push(`L${lineNum} [SR > ${block}]: ${bolds} bolds. SR max is 2.`);
    } else if ((section === 'PROFESSIONAL EXPERIENCE' || section === 'PROJECTS') && !ignored.has('no-bolds')) {
      // min_bolds_per_bullet (config/resume-gates.json): 1 = the 1-2 bold rule is a hard gate (default);
      // 0 = bold count is a style warning only (both the floor and the 3-bold cap).
      const boldSink = STYLE_MIN_BOLDS > 0 ? issues : warnings;
      if (bolds < Math.max(1, STYLE_MIN_BOLDS)) boldSink.push(`L${lineNum} [${section} > ${block}]: ${bolds} bolds. Experience/project bullets need 1-2 bolds (count, %, framework, key tool).`);
      if (bolds > 3) boldSink.push(`L${lineNum} [${section} > ${block}]: ${bolds} bolds. Hard cap is 3 (typical 1-2).`);
    }

    // R6: em-dash / en-dash (per-bullet check)
    if (bulletText.includes('—') || bulletText.includes('–')) {
      issues.push(`L${lineNum} [${section} > ${block}]: contains em-dash or en-dash. Use commas or standard hyphens.`);
    }

    // R7: passive voice (advisory — borrowed from verify-resume.mjs)
    const passiveHit = stripped.match(PASSIVE_VOICE);
    if (passiveHit) {
      warnings.push(`L${lineNum} [${section} > ${block}]: passive voice ("${passiveHit[0]}") — rewrite active, lead with the action. Judgment call — not a hard gate.`);
    }

    // R8: vague quantifier (advisory — borrowed from verify-resume.mjs)
    const vagueHit = stripped.match(VAGUE_QUANTIFIER);
    if (vagueHit) {
      warnings.push(`L${lineNum} [${section} > ${block}]: vague quantifier ("${vagueHit[0]}") — replace with a specific count or named system. Judgment call — not a hard gate.`);
    }

    // R8b: weak resume phrasing (advisory, added 2026-06-11). Catches the KNOWN weak words/connectives
    // automatically every run (load-independent), so a "letting"-class slip is flagged not shipped. The
    // Opus reviewer covers the novel ones a fixed list can't predict. Warning-only — judgment takes the
    // upgrade or keeps the word if the stronger form would inflate/misstate.
    for (const [re, fix] of WEAK_PHRASES) {
      const hit = stripped.match(re);
      if (hit) warnings.push(`L${lineNum} [${section} > ${block}]: weak phrasing ("${hit[0].trim()}") — prefer ${fix}. Judgment call — not a hard gate.`);
    }

    // WEAK VULN-MGMT LEAD (advisory, added 2026-07-01): the user has TWICE flagged that a bullet led by
    // bare "vulnerability management" reads weak alone. Surface it so it gets combined with penetration
    // testing AND/OR concrete named vuln classes — a raw count of "vulnerabilities" is NOT enough.
    if (section === 'PROFESSIONAL EXPERIENCE'
        && /^(led|drove|managed|owned|ran|performed|handled|responsible for)\s+vulnerability management\b/i.test(stripped)
        && !/penetration test|pentest|red team|authentication bypass|broken access|BFLA|BOLA|IDOR|injection|SQLi|XSS|RCE|privilege escalation|misconfigurat/i.test(stripped)) {
      warnings.push(`L${lineNum} [${section} > ${block}]: leads with bare "vulnerability management" — reads weak alone (user-flagged, recurring). Combine with penetration testing AND/OR name the concrete vuln classes uncovered (authentication bypass, broken access control, injection); a raw count of "vulnerabilities" is not enough. Judgment call — not a hard gate.`);
    }

    // AGGRESSIVE VERB MID-BULLET (advisory, added 2026-07-01): R2 only guards the OPENER, so a
    // hyperbolic verb mid-bullet slips (logged 2026-06-14: "defeating the patch" where "bypassing"
    // was correct). Flag the hyperbolic family ANYWHERE. "owned"/"destroy" excluded (legitimately
    // mean ownership / data-destruction findings).
    // NOTE: "defeat/defeating" deliberately EXCLUDED — it is legit offensive-security language ("defeating ASLR /
    // mitigations / a patch"), not hype. Only genuinely hyperbolic verbs are gated. (2026-07-14 corpus finding)
    const aggressiveMid = stripped.match(/\b(crush(es|ed|ing)?|smash(es|ed|ing)?|dominat(e|es|ed|ing)|obliterat(e|es|ed|ing)|conquer(s|ed|ing)?|annihilat(e|es|ed|ing)|pwn(s|ed|ing)?|slaughter(s|ed|ing)?|wreck(s|ed|ing)?)\b/i);
    if (aggressiveMid && !ignored.has('aggressive-verb')) {
      issues.push(`L${lineNum} [${section} > ${block}]: aggressive/hyperbolic verb ("${aggressiveMid[0]}") mid-bullet — replace with the precise technical term ("bypassed", "exploited", "eliminated", "reduced"). R2 guards only the opener; this catches it anywhere. Opt out with <!-- lint-ignore: aggressive-verb --> if genuinely accurate.`);
    }

    // FILLER (advisory, added 2026-06-24): surface slot-less padding to consider trimming.
    // Removable ONLY if it fills no slot AND is not JD-verbatim — Gate-1 keywords always stay.
    for (const fp of FILLER_PHRASES) {
      const hit = stripped.match(fp);
      if (hit) { warnings.push(`L${lineNum} [${section} > ${block}]: possible filler ("${hit[0].trim()}") — fills no completeness slot. Trim to a full 2 lines ONLY if it is slot-less AND not JD-verbatim (Gate-1 keywords always stay). Judgment call — not a hard gate.`); break; }
    }

    // PLAY-BY-PLAY "then" (advisory, added 2026-06-29): surface EVERY sequential "then" so the pattern is
    // never missed (no false negatives). KEEP when the "then" clause adds genuine cause->effect/impact
    // ("...then translating results into detection improvements" = offense->defense value); TIGHTEN to a
    // chaining/outcome construction ("chaining X with Y to Z") when it just narrates the next step. Single
    // "then" is good-or-bad by JUDGMENT, so this is a review prompt the worker/verifier resolves, never a
    // hard gate. Canonical rule: modes/_tailoring_rules.md connectives section.
    const thenCount = (stripped.match(/\bthen\b/gi) || []).length;
    // PRECISION-TIGHTENED 2026-06-29 (alert-budget: the broad recall version flagged ~1.56/resume, over the
    // ~<1/resume budget — mostly cause->effect KEEPS, which is noise). Flag only the HIGH-PRECISION narration shapes:
    //  (a) >=2 "then" in one bullet ("A, then B, then C" — always step-narration), OR
    //  (b) ", then <gerund>" whose clause carries NO impact signal (number/%/CVSS/cut/reduce/improve).
    // Cause->effect "then" that DOES carry impact ("...then translating results into a 40% drop") is a KEEP -> not flagged.
    // Trade (per the alert-budget rule): a bare no-comma single "then" ("creds then pivoted") now leaks to the
    // verifier craft-lens rather than inflating the advisory. Honest recall<->density rebalance, still advisory.
    const thenClauseHasImpact = /\bthen\b[^.]*?(\d|%|CVSS|\bcut\b|reduc|improv)/i.test(stripped);
    const thenGerundNarration = /,\s+then\s+\w+ing\b/i.test(stripped) && !thenClauseHasImpact;
    if (thenCount >= 2 || thenGerundNarration) {
      warnings.push(`L${lineNum} [${section} > ${block}]: sequential "then" — confirm it adds cause->effect/impact (KEEP) vs just narrating the next step (TIGHTEN to a chaining/outcome construction, e.g. "chaining X with Y to Z"). Judgment call — not a hard gate.`);
    }

    // R10: bare-claim / mechanism-compression detector (added 2026-06-11). The failure this
    // catches: a bullet that NAMES a vuln/attack class but drops the MECHANISM (the "how" — the
    // specific flaw, the exact technique), e.g. "Exploited BFLA and bypassed file-upload validation
    // across 10+ pentests" — three named flaws, zero mechanism. char-count can't see this (the
    // bullet is "full length"); XYZ position can't see it (metric is up front). This is the
    // Muni-standard "mechanism-level specificity" rule, mechanized. WARNING not a hard gate:
    // a deliberate SECONDARY-priority compression is legitimate (e.g. a red-team resume where the
    // web bullet is intentionally compressed so the AD-chain/wireless headlines keep their detail).
    // The warning FORCES an explicit judgment per bullet: add the mechanism, or confirm it's a
    // deliberate secondary compression. Applies to PROFESSIONAL EXPERIENCE + SECURITY RESEARCH only.
    if ((section === 'PROFESSIONAL EXPERIENCE' || section === 'PROJECTS' || section === 'SECURITY RESEARCH') && !ignored.has('mechanism')) {
      const low = stripped.toLowerCase();
      const NAMED_FLAWS = [
        'broken function level authorization', 'broken access control', 'bfla', 'idor',
        'sql injection', 'sqli', 'blind sql', 'stored xss', 'reflected xss', 'xss',
        'remote code execution', 'rce', 'xxe', 'ssti', 'csrf', 'ssrf',
        'authentication bypass', 'auth bypass', 'payment bypass', 'subscription bypass',
        'missing authorization', 'missing-authorization', 'privilege escalation', 'file-upload validation',
        'file upload', 'postmessage', 'prompt injection', 'jailbreak', 'denial-of-wallet',
        'ntlm relay', 'ad cs', 'kerberoasting', 'evil twin', 'path traversal', 'deserialization',
      ];
      // mechanism connectives = the bullet explains HOW (the flaw's actual mechanism), not just names it
      const MECHANISM = /\b(by |via |where |through |replaying|bypassing|chaining|abusing|hosting|capturing|trusted|without server-side|without proper|reached?|to reach|let a|sat upstream|reaching the|that reached|unsanitized|origin-validation|cross-origin|state as paid|call graph|kill chain|upstream of|escalat|source-to-sink|dangerous sink|taint|sink|proof-of-concept|root cause|multi-turn)/i;
      // VOLUME-FRAME = the bullet's SUBJECT is a COUNT of tests/findings/techniques, with the flaw
      // names as a deliberate breadth list (the "volume bullet" the user wants ALONGSIDE the named-
      // mechanism bullet). These are legitimate by design — naming types IS the point — so suppress.
      const VOLUME_FRAME = /\b\d+\+?\s*(?:[\w\-]+\s+){0,2}(penetration tests|pentests|vulnerabilities|engagements|adversarial techniques|injection classes|high-impact|incidents|findings|critical vulnerabilities|attack|techniques|scenarios|components)/i;
      // whole-word match (avoids "rce" matching inside "source", "xss" inside other tokens, etc.)
      const flawWordRe = (f) => new RegExp('(^|[^a-z0-9-])' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i');
      const flawsNamed = NAMED_FLAWS.filter(f => flawWordRe(f).test(low));
      // collapse overlapping matches (e.g. "xss" inside "stored xss") to a rough distinct count
      const distinctFlaws = flawsNamed.filter(f => !flawsNamed.some(g => g !== f && g.includes(f))).length;
      const hasMechanism = MECHANISM.test(low);
      // VOLUME vs STRIPPED is decided by ORDER, not char-position: a real volume bullet states the
      // COUNT before the flaw list ("4 techniques (prompt injection, jailbreak)"); a stripped bullet
      // names the FLAW first and mentions a count only in trailing context ("Exploited BFLA ...
      // across 10+ pentests"). So it's a volume bullet iff the volume frame precedes the first flaw.
      const volMatch = low.match(VOLUME_FRAME);
      const firstFlawIdx = Math.min(...flawsNamed.map(f => { const m = low.match(flawWordRe(f)); return m ? m.index : Infinity; }));
      const isVolumeBullet = volMatch && volMatch.index <= firstFlawIdx;
      const aggregationList = / (and|across|including|spanning) /.test(low);
      if (isVolumeBullet) {
        // legitimate breadth bullet — no flag
      } else if (distinctFlaws >= 2 && aggregationList && !/;|\. /.test(stripped)) {
        warnings.push(`L${lineNum} [${section} > ${block}]: ${distinctFlaws} named flaws compressed into one list ("${flawsNamed.slice(0,3).join(', ')}") with no mechanism and no volume frame — likely mechanism-stripped. Split into per-mechanism bullets (each its own "how"), keep a separate volume bullet for breadth. Opt-out: <!-- lint-ignore: mechanism -->.`);
      } else if (distinctFlaws >= 1 && !hasMechanism) {
        warnings.push(`L${lineNum} [${section} > ${block}]: names a flaw (${flawsNamed.slice(0,3).join(', ')}) as the subject but states NO mechanism (the "how") and is not a volume bullet. Add the specific mechanism (what made it exploitable) OR mark <!-- lint-ignore: mechanism --> if deliberate secondary compression. Length passing is NOT detail passing.`);
      }
    }

    // R9: backticks (HARD gate, added 2026-06-08). template-resume.py's inline parser only
    // handles **bold** — it has NO inline-code support, so backticks render as literal
    // grave-accent characters in the DOCX/PDF. Strip the backticks, keep the token
    // (e.g. `eval()` -> eval()). Same render-artifact class as the em-dash gate.
    if (!FROM_LATEX && bulletText.includes('`')) {
      issues.push(`L${lineNum} [${section} > ${block}]: contains backtick(s) — template-resume.py renders them literally (no inline-code support). Strip the backticks, keep the token.`);
    }
  }

  // Em-dash / en-dash check on ALL non-bullet lines too (summary paragraph, education line, etc.)
  // Skip code/HTML-comment lines and top-level section markers (## ...). H3 ### titles ARE checked.
  // EXCEPTION: SUBTITLE HTML comment content renders visibly under the candidate's name in the
  // template (template-resume.py:90 extracts and writes it as paragraph 1). Inspect its content,
  // not the comment wrapper, for em-dashes.
  const subtitleMatch = line.match(/^<!--\s*SUBTITLE:\s*(.+?)\s*-->\s*$/);
  if (subtitleMatch && (subtitleMatch[1].includes('—') || subtitleMatch[1].includes('–'))) {
    issues.push(`L${lineNum} [SUBTITLE]: SUBTITLE comment contains em-dash or en-dash and renders VISIBLY under the name on the resume. Use commas or standard hyphens.`);
  } else if (!line.startsWith('- ') && !line.startsWith('## ') && !line.startsWith('# ') && !line.startsWith('<!') && (line.includes('—') || line.includes('–'))) {
    issues.push(`L${lineNum} [${section || 'TOP'}]: contains em-dash or en-dash. Use commas or standard hyphens.`);
  }

  // Backticks on non-bullet content lines (summary paragraph, education line) — same render
  // artifact as R9: template-resume.py prints them literally. Bullets are handled in R9 above.
  if (!FROM_LATEX && !line.startsWith('- ') && !line.startsWith('#') && !line.startsWith('<!') && line.includes('`')) {
    issues.push(`L${lineNum} [${section || 'TOP'}]: contains backtick(s) — renders literally in DOCX. Strip the backticks, keep the token.`);
  }
}

// Flush last block tracker
if (currentBlockEntry) blockBulletCounts.push(currentBlockEntry);

// 1-bullet block warning in PE / PROJECTS / SECURITY RESEARCH (added 2026-05-05, softened to warning 2026-05-06)
// Rationale: 1-bullet blocks render as visually incomplete in most cases. NOT a hard gate —
// judgment call: sometimes a 1-bullet block is the right answer (e.g., a recent role with
// genuinely only one JD-relevant accomplishment). Surface it for review; my judgment decides.
for (const b of blockBulletCounts) {
  if (b.count === 1) {
    warnings.push(`L${b.lineNum} [${b.section} > ${b.block}]: only 1 bullet (often visually incomplete). Consider adding a 2nd defensible bullet OR dropping the entire block. Judgment call — not a hard gate.`);
  }
  // Per-block bullet cap (added 2026-06-08, borrowed from verify-resume.mjs). >12 in one block
  // is almost always bloat that forces a 3rd page; trim to the strongest JD-relevant bullets.
  // Advisory only — page/trim decisions are judgment, not a hard gate.
  if (b.count > 12) {
    warnings.push(`L${b.lineNum} [${b.section} > ${b.block}]: ${b.count} bullets (>12) — likely bloat; trim to the strongest JD-relevant bullets before render. Judgment call — not a hard gate.`);
  }
}

// SR 6-SLOT COMPLETENESS check (advisory, added 2026-06-24, expanded 2026-07-13 to the full rubric).
// ENFORCES the finding-completeness rule (feedback_security_research_workflow + density): every SR finding,
// across its title + 2 bullets, should answer the reader's 6 questions — What (vuln class) / Where (specific
// locus) / Severity (CVSS/CWE) / Mechanism (why it worked) / Impact (what it enabled) / Proof (real / how found).
// Advisory: Where and Proof are heuristic (a CVE id in the title already satisfies Proof), so this surfaces gaps
// for judgment rather than hard-failing. Self-contained re-scan of rawLines — zero regression risk.
{
  // HARD slots (What/Severity/Mechanism/Impact — hardened 2026-07-14, user request): a finding missing any of
  // these FAILS lint. SOFT slots (Where/Proof) stay advisory (heuristic; a CVE-in-title covers Proof). Per-finding
  // opt-out for a rare honest exception: <!-- lint-ignore: sr-slots --> on the line ABOVE the ### title.
  const SLOTS = [
    { name: 'What (vuln class)', hard: true, re: /\b(?:sqli|sql injection|xss|cross-site scripting|rce|remote code execution|csrf|ssrf|idor|lfi|rfi|xxe|ssti|crlf|injection|authentication bypass|auth\w*\s+bypass|account takeover|privilege escalation|deserializ\w+|object injection|arbitrary file|path traversal|open redirect|broken (?:access control|authentication|authorization)|bola|bfla|prompt injection|jailbreak)\b|\bCWE-\d+/i },
    { name: 'Where (specific locus)', hard: false, re: /\b(?:endpoint|parameter|param|function|method|header|cookie|field|route|handler|sink|module|plugin|component|api|form|upload|query|order by|import layer|sub-array|table|column|input|url|path|file|page|session|token|nonce|entrypoint)\b/i },
    { name: 'Severity (CVSS/CWE)', hard: true, re: /\bCVSS\b|\bCWE-\d+/i },
    { name: 'Mechanism (the "how")', hard: false, re: /\b(?:by |via |where |through |because |due to |nest\w+|chain\w+|bypass\w*|manipulat\w*|tamper\w*|unvalidated|unsanitiz\w*|reachable|no (?:allowlist|prepared statement|lockout|validation|check)|without (?:a )?(?:server-side )?(?:validation|check|authoriz\w+|sanitiz\w+))\b/i },
    { name: 'Impact (so-what)', hard: false, re: /\b(?:enabl\w*|expos\w*|permitt\w*|grant\w*|allow\w*|let\w*|compromis\w+|take\s*over|account takeover|webshell|rogue admin|dump\w*|database-wide|exfil\w*|hashes|credentials|to (?:read|extract|upload|execute|access|escalat\w+|impersonat\w+|hijack|forge))\b/i },
    { name: 'Proof (real / how found)', hard: false, re: /\bCVE-\d{4}-\d+|\b(?:confirmed|manual\w*|proof|poc|reproduc\w+|curl|screenshot|no scanner|kill chain|\d[\d,]*\+?\s*requests)\b/i },
  ];
  let inSR = false, title = null, fullTitle = '', tLine = 0, bullets = [], optOut = false;
  const flush = () => {
    if (title && bullets.length) {
      const combined = (fullTitle + ' ' + bullets.join(' '));   // FULL title (not the 48-char display label) so a CVE id in the title counts
      const missHard = SLOTS.filter(s => s.hard && !s.re.test(combined)).map(s => s.name);
      const missSoft = SLOTS.filter(s => !s.hard && !s.re.test(combined)).map(s => s.name);
      if (missHard.length && !optOut) {
        issues.push(`L${tLine} [SECURITY RESEARCH > ${title}]: finding MISSING required slot(s): ${missHard.join(', ')}. Every finding needs at minimum What (vuln class) + Severity (CVSS/CWE) across the title + 2 bullets (Mechanism + Impact are advisory). Add the real detail, or opt out with <!-- lint-ignore: sr-slots --> above the finding.`);
      } else if (missHard.length && optOut) {
        warnings.push(`L${tLine} [SECURITY RESEARCH > ${title}]: missing ${missHard.join(', ')} (opted out via sr-slots). Judgment call.`);
      }
      if (missSoft.length) {
        warnings.push(`L${tLine} [SECURITY RESEARCH > ${title}]: may be missing slot(s): ${missSoft.join(', ')} (Where/Proof — advisory; a CVE id in the title covers Proof). Judgment call — not a hard gate.`);
      }
    }
  };
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i].trim();
    if (l.startsWith('## ')) { flush(); inSR = /SECURITY RESEARCH/i.test(l); title = null; fullTitle = ''; bullets = []; continue; }
    if (!inSR) continue;
    if (l.startsWith('### ')) { flush(); fullTitle = l.replace(/^###\s*/, ''); title = fullTitle.slice(0, 48); tLine = i + 1; bullets = []; optOut = /<!--\s*lint-ignore:\s*sr-slots\b/i.test((rawLines[i - 1] || '').trim()); continue; }
    if (l.startsWith('- ')) bullets.push(l);
  }
  flush();
}

// 3-LINE DENSITY ratio (advisory, added 2026-06-24). R4 already warns per-bullet; this surfaces the
// AGGREGATE (the "too many 3-liners reads heavy" concern). Does NOT add a rule — it makes the existing
// R4 signal visible at the resume level so the verbose ones get tightened (filler only, never content).
{
  const threeLine = warnings.filter(w => /renders to ~3 lines/.test(w)).length;
  const totalBullets = blockBulletCounts.reduce((s, b) => s + b.count, 0) || 1;
  const pct = Math.round((threeLine / totalBullets) * 100);
  if (threeLine / totalBullets > 0.40) {
    warnings.push(`[3-LINE DENSITY]: ${threeLine}/${totalBullets} bullets (${pct}%) render to ~3 lines — reads heavy. Tighten the verbose ones to a full 2 lines by removing FILLER ONLY (never strip metric/method/impact/JD-verbatim). 3 lines is fine where the point demands it. Judgment call — not a hard gate.`);
  }
}

// Skills-section dedupe check (added 2026-05-16): same item appearing in 2+ skill categories
// is bloat without ATS benefit. Informational warning, not a hard gate (some overlap may be
// intentional for keyword density). Per `feedback_skills_no_inner_bolds.md` adjacency.
{
  const fileLines = text.split('\n');
  let inSkills = false;
  const tokenToCats = {};
  let catCount = 0;
  for (const line of fileLines) {
    if (line.startsWith('## ') && canonicalSection(line.slice(3)) === 'SKILLS & CERTIFICATIONS') { inSkills = true; continue; }
    if (inSkills && line.startsWith('## ')) { inSkills = false; continue; }
    if (!inSkills) continue;
    const m = line.match(/^\*\*([^:]+):\*\*\s*(.+)$/);
    if (!m) continue;
    const cat = m[1].trim();
    catCount++;
    const vals = m[2].split(/[,;]/).map(v => v.replace(/\(.*?\)/g, '').trim()).filter(v => v && v.length > 1);
    for (const v of vals) {
      const norm = v.toLowerCase().replace(/[^a-z0-9 \/]/g, '').replace(/\s+/g, ' ').trim();
      if (!norm || norm.length < 3) continue;
      if (!tokenToCats[norm]) tokenToCats[norm] = new Set();
      tokenToCats[norm].add(cat);
    }
  }
  const dedupeOptOut = /<!--\s*lint-ignore:\s*skills-dedupe\b/i.test(text);
  const dupes = Object.entries(tokenToCats).filter(([_, cats]) => cats.size >= 2);
  if (dupes.length > 0) {
    for (const [tok, cats] of dupes) {
      const msg = `[SKILLS DEDUPE]: "${tok}" appears in ${cats.size} categories (${[...cats].join(' | ')}). Each skill belongs in exactly ONE category — consolidate. Opt out with <!-- lint-ignore: skills-dedupe -->.`;
      (dedupeOptOut ? warnings : issues).push(dedupeOptOut ? msg + ' (opted out)' : msg);
    }
  }
  // Skills-weight warning (added 2026-05-25): a heavy SKILLS section is the main driver of a
  // 3rd page, and ATS scores keyword PRESENCE not category count — so finely-split categories
  // give zero ATS benefit, only visual bloat. JUDGMENT CALL: keep any category that earns its
  // place (JD-relevant AND proof-backed); trim only non-JD, non-proof filler. Never a hard gate.
  if (catCount > SKILLS_CAT_WARN) {
    const weightOptOut = /<!--\s*lint-ignore:\s*skills-weight\b/i.test(text);
    const msg = `[SKILLS WEIGHT]: ${catCount} skill categories (>${SKILLS_CAT_WARN}) — heavy SKILLS is the top page-3 driver; ATS scores keyword presence, not category count. Fold/cut to <=${SKILLS_CAT_WARN}, or opt out with <!-- lint-ignore: skills-weight -->.`;
    (weightOptOut ? warnings : issues).push(weightOptOut ? msg + ' (opted out)' : msg);
  }
}

// Bullet near-duplicate detection (added 2026-05-25): flag pairs of bullets that read like the
// SAME accomplishment rephrased (same distinctive keywords). Repetition gives no ATS benefit
// (presence is binary, not frequency-weighted) and reads as padding to a human. JUDGMENT CALL:
// a second bullet that adds NEW info (different metric/scope/tool) earns its place; a pure
// rephrase should be merged or cut. Informational warning — never fails the gate.
{
  const tokenize = (s) => new Set(
    (s.toLowerCase().match(/[a-z0-9][a-z0-9+#./-]*/g) || [])
      .filter(t => t.length >= 4 && !DUP_STOP.has(t))
  );
  const tokenized = allBullets.map(b => ({ ...b, toks: tokenize(b.stripped) }));
  for (let i = 0; i < tokenized.length; i++) {
    for (let j = i + 1; j < tokenized.length; j++) {
      const a = tokenized[i], b = tokenized[j];
      if (a.toks.size < DUP_MIN_SHARED || b.toks.size < DUP_MIN_SHARED) continue;
      let inter = 0;
      for (const t of a.toks) if (b.toks.has(t)) inter++;
      const union = a.toks.size + b.toks.size - inter;
      const jaccard = union ? inter / union : 0;
      if (jaccard >= DUP_THRESHOLD && inter >= DUP_MIN_SHARED) {
        warnings.push(`[BULLET DUP]: L${a.lineNum} (${a.section} > ${a.block}) ~ L${b.lineNum} (${b.section} > ${b.block}) share ${inter} keywords (${Math.round(jaccard * 100)}% overlap) — possible rephrased duplicate. Keep the stronger; the other must add NEW info (metric/scope/tool) or be cut. Judgment call.`);
      }
    }
  }
}

// Summary length
if (summaryAccumulator.trim()) {
  const sumLines = approxLines(summaryAccumulator.trim(), APPROX_SUMMARY_CHARS_PER_LINE);
  if (sumLines < GATES.summary_min_lines) issues.push(`Professional Summary: ~${sumLines} rendered lines (${summaryAccumulator.trim().length} chars). Below ${GATES.summary_min_lines}-line minimum.`);
  if (sumLines > GATES.summary_max_lines) issues.push(`Professional Summary: ~${sumLines} rendered lines (${summaryAccumulator.trim().length} chars). Exceeds ${GATES.summary_max_lines}-line maximum.`);

  // Bold count in summary
  const sumBolds = (summaryAccumulator.match(/\*\*[^*]+\*\*/g) || []).length;
  if (sumBolds > GATES.summary_max_bolds) issues.push(`Professional Summary: ${sumBolds} bolds. Max ${GATES.summary_max_bolds}.`);

  // IDENTITY-OPENER check (advisory, added 2026-07-13 — worklist #1). Rule
  // (feedback_summary_identity_not_specialty_tenure): lead with role IDENTITY ("Security engineer
  // with N+ years ..."), not tenure-first ("3+ years of ...") and not a filler adjective. Checks the
  // first ~8 words of the summary. Advisory — some identity phrasings are unusual but valid.
  const sumOpen = stripMarkdown(summaryAccumulator.trim()).split(/\s+/).slice(0, 8).join(' ');
  const IDENTITY = /\b(engineer|analyst|consultant|researcher|specialist|professional|architect|tester|pentester|hacker|lead|manager)\b/i;
  if (/^\s*\d+\+?\s*years?\b/i.test(sumOpen)) {
    warnings.push(`Professional Summary: opens with TENURE ("${sumOpen.slice(0, 40)}...") — lead with role IDENTITY instead ("Security engineer with N+ years ..."), tenure follows. Judgment call — not a hard gate.`);
  } else if (!IDENTITY.test(sumOpen)) {
    warnings.push(`Professional Summary: first 8 words carry no role-identity noun ("${sumOpen.slice(0, 40)}...") — lead with WHO you are ("Security engineer ...", "Offensive security consultant ..."), not a filler adjective or duty. Judgment call — not a hard gate.`);
  }
}

// Reverse-chronological order check (by end date primary, start date tiebreaker)
for (let i = 1; i < expRoleDates.length; i++) {
  const prev = expRoleDates[i - 1];
  const curr = expRoleDates[i];
  // Primary: end date (Present > Mar 2026 > Nov 2025 etc.)
  if (prev.endKey < curr.endKey) {
    issues.push(`L${curr.line}: "${curr.role}" (${curr.raw}) ends LATER than preceding role "${prev.role}" (${prev.raw}). Reverse-chronological: roles ending more recently come first; current/Present roles come before completed contracts that ended earlier.`);
  } else if (prev.endKey === curr.endKey && prev.startKey < curr.startKey) {
    // Tiebreaker: same end date → later start comes first
    issues.push(`L${curr.line}: "${curr.role}" (${curr.raw}) starts AFTER preceding role "${prev.role}" (${prev.raw}) with same end date. PROFESSIONAL EXPERIENCE must be reverse-chronological.`);
  }
}

// ── NO-LOCATION in header (advisory, worklist #18, added 2026-07-13). Rule (feedback_no_location_on_resume):
// subtitle = role-descriptor only, no geography anywhere in the header. Scans ONLY the header region (before
// the first '## ') and skips the H1 title line (which often carries a company/role that can look like a place),
// so a state/city legitimately named in a bullet is never flagged. Advisory.
{
  const headEnd = rawLines.findIndex((l) => l.trim().startsWith('## '));
  const headText = rawLines.slice(0, headEnd < 0 ? rawLines.length : headEnd).join('\n');
  const optOut = GATES.location_in_header_ok || /<!--\s*lint-ignore:\s*location\b/i.test(headText);
  // Only scan the RENDERED header (SUBTITLE value + contact line) — NOT build-notes comment blocks or the
  // H1 title, which carry CVE ids (…-31266 looks like a ZIP), acronyms (", DAST" looks like ", ST"), and
  // dates. (bug fix 2026-07-14: the comment block was false-positiving the no-location gate.)
  const subtitle = (headText.match(/<!--\s*SUBTITLE:\s*([\s\S]*?)-->/i) || [, ''])[1];
  const nonComment = headText.replace(/<!--[\s\S]*?-->/g, ' ')
    .split('\n').filter((l) => !l.trim().startsWith('#')).join(' ');
  const head = subtitle + ' ' + nonComment;
  const STATES = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|kansas|kentucky|louisiana|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|oklahoma|oregon|pennsylvania|tennessee|vermont|virginia|wisconsin|wyoming)\b/i;
  // "City, ST" = a proper-case city word + comma + a REAL 2-letter state postal code (not just any two
  // capitals — that false-matched subtitle acronyms like ", AI/LLM", ", CI/CD"). (bug fix 2026-07-14)
  const CITY_ST = /\b[A-Z][a-z]{2,}(?:[\s.][A-Z][a-z]+)*,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;
  const hits = [];
  if (CITY_ST.test(head)) hits.push('"City, ST" pattern');
  if (/\b\d{5}(-\d{4})?\b/.test(head)) hits.push('ZIP code');
  if (/\b(remote|hybrid|on-?site)\b/i.test(head)) hits.push('work-mode word');
  if (STATES.test(head)) hits.push('US state name');
  if (hits.length) {
    const msg = `[HEADER]: LOCATION in the header/subtitle (${hits.join(', ')}) — resumes carry NO geography (subtitle = role-descriptor only). Remove it, or opt out with <!-- lint-ignore: location -->.`;
    if (optOut) warnings.push(msg + ' (opted out)');
    else issues.push(msg);
  }
}

// ── DIALECT / section-presence guard (advisory, worklist #19, added 2026-07-13). template-resume.py needs a
// strict md dialect or a section renders EMPTY silently. This surfaces a MISSING required top-level section
// before render (render also prints roles/findings/projects counts; the mandatory PDF read is the backstop).
{
  // HARD (hardened 2026-07-14, user on Word->PDF path). template-resume.py renders a missing/misnamed section
  // BLANK with no error, so a missing required section is a definite render break, not a judgment call. Opt-out:
  // <!-- lint-ignore: dialect -->. (Corpus-validated: 0/40 real resumes lack these, so zero false-fail risk.)
  const REQUIRED = ['## PROFESSIONAL SUMMARY', '## PROFESSIONAL EXPERIENCE', '## SKILLS', '## EDUCATION'];
  const body = rawLines.join('\n');
  const optOut = /<!--\s*lint-ignore:\s*dialect\b/i.test(body);
  const present = new Set(rawLines.filter((l) => l.startsWith('## ')).map((l) => '## ' + canonicalSection(l.slice(3)).replace(/ & CERTIFICATIONS$/, '')));
  const absent = REQUIRED.filter((h) => !present.has(h));
  // A resume converted from LaTeX (check-resume.mjs on a .tex) renders from the .tex, not template-resume.py,
  // so the template's SUBTITLE comment does not apply to it.
  const fromLatex = /<!--\s*source:\s*latex\b/i.test(body);
  if (absent.length) {
    const msg = `[DIALECT]: missing required section(s): ${absent.map((s) => s.replace('## ', '')).join(', ')} — template-resume.py will render this BLANK with no error. Add the section, or opt out with <!-- lint-ignore: dialect -->.`;
    (optOut ? warnings : issues).push(optOut ? msg + ' (opted out)' : msg);
  }
  if (!fromLatex && !/<!--\s*SUBTITLE:/.test(body)) {
    const msg = `[DIALECT]: no <!-- SUBTITLE: ... --> comment — the role-descriptor under the name renders BLANK. Add it, or opt out with <!-- lint-ignore: dialect -->.`;
    (optOut ? warnings : issues).push(optOut ? msg + ' (opted out)' : msg);
  }
}

// ── SR STRUCTURE (advisory, worklist #8/#9, added 2026-07-13). Rule (feedback_security_research_workflow):
// 2-3 findings per resume; EXACTLY 2 bullets per finding. Count-only — the "JD-picked / right findings"
// judgment stays manual. Advisory (warnings), zero regression.
{
  let inSR = false, findings = 0, curBullets = 0, curTitle = '', curLine = 0, curOptOut = false;
  const flushF = () => {
    if (curTitle && curBullets !== 2) {
      const msg = `L${curLine} [SECURITY RESEARCH > ${curTitle}]: ${curBullets} bullet(s) — SR findings must have EXACTLY 2 (What/Where/Severity/Mechanism/Impact/Proof split across them). Fix, or opt out with <!-- lint-ignore: sr-bullets --> above the finding.`;
      if (curOptOut) warnings.push(msg + ' (opted out)');
      else issues.push(msg);
    }
  };
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i].trim();
    if (l.startsWith('## ')) { flushF(); inSR = /SECURITY RESEARCH/i.test(l); curTitle = ''; curBullets = 0; continue; }
    if (!inSR) continue;
    if (l.startsWith('### ')) { flushF(); findings++; curTitle = l.replace(/^###\s*/, '').slice(0, 40); curLine = i + 1; curBullets = 0; curOptOut = /<!--\s*lint-ignore:\s*sr-bullets\b/i.test((rawLines[i - 1] || '').trim()); continue; }
    if (l.startsWith('- ')) curBullets++;
  }
  flushF();
  if (findings > 0 && (findings < 2 || findings > 3)) {
    const srCountOptOut = /<!--\s*lint-ignore:\s*sr-count\b/i.test(text);
    const msg = `[SECURITY RESEARCH]: ${findings} finding(s) — must be 2-3 (offensive/appsec 3, defensive 2). Opt out with <!-- lint-ignore: sr-count -->.`;
    (srCountOptOut ? warnings : issues).push(srCountOptOut ? msg + ' (opted out)' : msg);
  }
}

// ── VERB-OPENER VARIETY (advisory, worklist #5, added 2026-07-13). Rule (feedback_bullet_ordering /
// density): never repeat the same bullet opener within a role/finding block — the "Executed x3" template
// smell. Self-contained rescan of rawLines: flags a consecutive same-opener, and any opener used 3+ times
// in one block. Advisory (console via warnings), so no currently-passing resume can newly fail.
{
  // HARD (hardened 2026-07-14, user request): a consecutive same opener, or the same opener 3+ times in one
  // block, FAILS — the "Executed x3" template smell. Per-block opt-out: <!-- lint-ignore: verb-repeat --> on
  // the ### block-title line (or the ## line for a section-level block).
  let sec = '', blk = '', openers = [], blkOptOut = false;
  const OPEN_SECTIONS = /PROFESSIONAL EXPERIENCE|PROJECTS|SECURITY RESEARCH/;
  const flush = () => {
    if (!OPEN_SECTIONS.test(sec) || openers.length < 2) return;
    const sink = blkOptOut || !STYLE_VERB_REPEAT_HARD ? warnings : issues;
    const tail = blkOptOut ? ' (opted out)' : ' Opt out with <!-- lint-ignore: verb-repeat --> on the block title.';
    for (let i = 1; i < openers.length; i++) {
      if (openers[i].w && openers[i].w === openers[i - 1].w) {
        sink.push(`L${openers[i].line} [${sec} > ${blk}]: opener "${openers[i].w}" repeats the previous bullet's opener — vary the verb within a block (template smell).${tail}`);
      }
    }
    const counts = {};
    for (const o of openers) counts[o.w] = (counts[o.w] || 0) + 1;
    for (const [w, c] of Object.entries(counts)) {
      if (c >= 3) sink.push(`[${sec} > ${blk}]: opener "${w}" used ${c}x in one block — vary the verbs.${tail}`);
    }
  };
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i].trim();
    if (l.startsWith('## ')) { flush(); sec = canonicalSection(l.replace(/^##\s*/, '')); blk = ''; openers = []; blkOptOut = /<!--\s*lint-ignore:\s*verb-repeat\b/i.test(l); continue; }
    if (l.startsWith('### ')) { flush(); blk = l.replace(/^###\s*/, '').slice(0, 40); openers = []; blkOptOut = /<!--\s*lint-ignore:\s*verb-repeat\b/i.test(l) || /<!--\s*lint-ignore:\s*verb-repeat\b/i.test((rawLines[i - 1] || '').trim()); continue; }
    if (l.startsWith('- ')) {
      const w = stripMarkdown(l).trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, '');
      openers.push({ w, line: i + 1 });
    }
  }
  flush();
}

// ── REGISTER + WEAK-VERB scan (advisory, added 2026-07-02) — output-check for "JD-verbatim borrowed without
// strengthening": casual JD-voice echoes and flabby verbs. Mirror the JD's TERMS, not its register. Warning-only.
{
  const CASUAL = /looks scary|hand-holding|in the same breath|\bI can talk\b|\byou can talk\b|talk through end to end/i;
  const WEAK = /\bresponsible for\b|\binvolved in\b|\bhelp(?:ed|s|ing)? (?:to |the )?[a-z]|\bassist(?:ed|s|ing)? (?:with|in|the)\b|\bwork(?:ed|ing)? on\b/i;
  const WEAK_OPENER = /^-\s+(?:help|helped|assist|assisted|participat|worked on|responsible)\b/i;
  const ALLOW = /ai-assisted|ml-assisted|\bassistant\b|assisted (?:detection|vulnerabilit|security|code|analysis)/i;
  rawLines.forEach((ln, i) => {
    const t = ln.trim();
    if (t.startsWith('<!--') || t.startsWith('#')) return;               // skip comments/headers
    const isBullet = /^-\s+/.test(t);
    const cm = ln.match(CASUAL);
    if (cm) warnings.push(`L${i + 1} [REGISTER]: casual JD-voice ("${cm[0]}") — mirror the JD's TERMS, not its register; rewrite in professional resume voice.`);
    if (!ALLOW.test(ln) && (WEAK_OPENER.test(t) || (isBullet && WEAK.test(ln)))) {
      const wm = t.match(WEAK_OPENER) || ln.match(WEAK);
      warnings.push(`L${i + 1} [WEAK VERB]: flabby phrasing ("${(wm ? wm[0] : '').trim()}") — use a strong past-tense verb + concrete impact (JD keywords strengthened, not pasted).`);
    }
  });
}

// ── lint-ignore SUPPRESSION-RATIO gate (HARD) — the anti-padding wall.
{
  // Real resume bullets sit at column 0 ("- ..."); indented "- " lines are comment-internal
  // (e.g. notes inside a <!-- ... --> header block) and must NOT count toward the denominator.
  const bodyBullets = rawLines.filter((l) => l.startsWith('- ')).length;
  const suppressions = rawLines.filter((l) => /^<!--\s*lint-ignore:/.test(l)).length;
  const ratio = bodyBullets ? suppressions / bodyBullets : 0;
  if (ratio > SUPPRESSION_RATIO_MAX) {
    issues.push(
      `lint-ignore suppression ratio ${suppressions}/${bodyBullets} (${Math.round(ratio * 100)}%) exceeds ${Math.round(SUPPRESSION_RATIO_MAX * 100)}% — the linter is being STEPPED OVER, not cleared. ` +
      `Re-audit each suppressed bullet: STRENGTHEN it (lead with the real metric/scope) or CUT it. A lint-ignore is legitimate ONLY for a genuinely strong, genuinely metric-less bullet ` +
      `(a single finding, an assessment/design/knowledge-sharing bullet) — never to pass padding. "Thin" is fixed by THICKER bullets + correct per-role counts, not more suppressed bullets. ` +
      `See modes/_tailoring_rules.md "lint-ignore DISCIPLINE".`
    );
  }
}

if (warnings.length > 0) {
  console.warn(`\n⚠️  Advisory warnings (informational, don't fail gate):`);
  for (const w of warnings) console.warn(`  • ${w}`);
}

if (issues.length === 0) {
  console.log(`✅ Lint passed: ${FILE}`);
  console.log(`   ${rawLines.length} lines · ${expRoleDates.length} roles · summary OK · ${warnings.length} advisory warning(s)`);
  process.exit(0);
} else {
  console.error(`❌ Lint failed: ${FILE} — ${issues.length} issue(s):`);
  for (const iss of issues) console.error(`  • ${iss}`);
  process.exit(1);
}
