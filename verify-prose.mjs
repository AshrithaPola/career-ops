#!/usr/bin/env node
/**
 * verify-prose.mjs — Voice/specificity advisor for PROSE (cover letters, application answers).
 *
 * Purpose: flag generic AI-filler vocabulary and cliché constructions so the writing reads
 * like YOU wrote it. This is a VOICE check, NOT a detector-evasion tool — there is no
 * perplexity/burstiness gaming and no "introduce deliberate imperfections" tactic. The goal
 * is plainer, more specific writing; that aligns with the honesty-first ethic, it does not
 * fight it.
 *
 * SCOPE: built for cover letters and application-form answers (prose). It is NOT wired into
 * the resume lint, because XYZ resume bullets rarely contain flowery prose and the noise
 * would erode trust in the real resume gates. You MAY run it on a resume summary by hand.
 *
 * BEHAVIOUR: warning-only / advisory. It NEVER blocks — exit code is 0 even when it finds
 * suggestions (exit 2 only on bad usage / unreadable file). Nothing in the render pipeline
 * or the resume hard-gates is affected by this script.
 *
 * PRUNED LIST: the shared reference's blocklist included words that are legitimate security
 * vocabulary (dynamic→DAST, orchestrate→SOAR/ReconX, robust→robust auth, landscape→threat
 * landscape, navigate, foster). Those are deliberately REMOVED here to avoid false positives.
 * Only unambiguous filler remains.
 *
 * Usage:
 *   node verify-prose.mjs <file.md|file.txt>
 */

import fs from 'fs';

// ── Filler vocabulary (pruned: security-legit terms removed) ──────────────────
const AI_VOCAB = [
  'delve', 'tapestry', 'meticulous', 'meticulously', 'embark',
  'testament to', 'underscore', 'nuanced', 'pivotal',
  'multifaceted', 'transformative', 'groundbreaking', 'revolutionary',
  'harness the power', 'streamline', 'unlock', 'seamless',
  'vibrant', 'synergy', 'paradigm', 'actionable',
  'thought-provoking', 'resonate', 'elevate', 'empower', 'revolutionize',
  'catalyze', 'bolster', 'amplify', 'utilize',
  'facilitate', 'realm', 'cornerstone',
  'crucially,', 'importantly,', 'notably,', 'ultimately,', 'subsequently,',
  'it is important to note', "it's worth noting", 'needless to say',
  'first and foremost', 'in conclusion,', 'in summary,', 'to summarize,',
  'all things considered', 'at the end of the day',
  'not only does this', 'studies have shown', 'experts argue',
  'move the needle', 'game changer', 'drive business value',
  'thought leadership', 'as we have seen', 'as previously mentioned',
  // corporate-jargon-in-security imports (ref §7.1)
  'holistic approach', 'industry best practices', 'significant business impact',
  'leveraging industry', 'business value',
];

// 'leverage' is filler but worth its own note (very common, weak verb)
const WEAK_VERBS = ['leverage', 'leverages', 'leveraging', 'leveraged'];

// ── Negative-parallelism constructions (ref §3.4) ─────────────────────────────
const NEG_PARALLEL = [
  { re: /\bnot only\b[^.]*\bbut also\b/i, label: '"not only X, but also Y"' },
  { re: /\bit'?s not (just |about )?[^.]*,?\s*it'?s\b/i, label: '"it\'s not X, it\'s Y"' },
  { re: /\bisn'?t just a\b/i, label: '"isn\'t just a X"' },
  { re: /\bno \w+\. no \w+\. just\b/i, label: '"No X. No Y. Just Z."' },
];

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node verify-prose.mjs <file.md|file.txt>');
    process.exit(2);
  }
  if (!fs.existsSync(file)) {
    console.error(`✗ ${file}: file not found`);
    process.exit(2);
  }
  const raw = fs.readFileSync(file, 'utf8');
  const lines = raw.split('\n');

  const hits = [];
  lines.forEach((line, i) => {
    const lower = line.toLowerCase();
    for (const w of AI_VOCAB) {
      if (lower.includes(w)) hits.push({ ln: i + 1, kind: 'filler', what: w, line: line.trim() });
    }
    for (const v of WEAK_VERBS) {
      if (new RegExp(`\\b${v}\\b`, 'i').test(line)) hits.push({ ln: i + 1, kind: 'weak-verb', what: v, line: line.trim() });
    }
    for (const p of NEG_PARALLEL) {
      if (p.re.test(line)) hits.push({ ln: i + 1, kind: 'cliché', what: p.label, line: line.trim() });
    }
    // DASH check (added 2026-07-01): the no-dashes rule governs chat-drafted prose too (repeat
    // slip 2026-05-29 + 2026-06-20 on application answers). Flag em/en dashes here so a draft
    // gets cleaned before sending, not just resume files (which the resume linter already guards).
    const dm = line.match(/[—–]/);
    if (dm) hits.push({ ln: i + 1, kind: 'dash', what: dm[0], line: line.trim() });
  });

  console.log(`\nverify-prose (ADVISORY — warning-only, never blocks): ${file}`);
  if (hits.length === 0) {
    console.log('✓ No AI-filler / cliché patterns detected. Reads clean.\n');
    process.exit(0);
  }

  const byKind = { filler: [], 'weak-verb': [], 'cliché': [], dash: [] };
  for (const h of hits) byKind[h.kind].push(h);

  const emit = (title, arr) => {
    if (!arr.length) return;
    console.log(`\n  ${title} (${arr.length}):`);
    for (const h of arr) console.log(`    L${h.ln}: "${h.what}"  — ${h.line.slice(0, 90)}`);
  };
  emit('Generic AI filler — replace with a specific, concrete word', byKind.filler);
  emit('Weak verb — prefer a precise action (built / found / shipped / cut)', byKind['weak-verb']);
  emit('Cliché construction — rewrite plainly', byKind['cliché']);
  emit('Em/en dash — no-dashes rule applies to chat drafts too; use commas or standard hyphens', byKind.dash);

  console.log(`\n  ${hits.length} suggestion(s). Judgment items NOT auto-checked (apply by eye):`);
  console.log('    • Rule-of-three overuse: if everything comes in triads (\"robust, scalable, and secure\"), vary it.');
  console.log('    • Specificity (ref §7.1): prefer real CVE/tool/PoC/timeline over abstract ("send a crafted request").\n');
  process.exit(0); // advisory: never blocks
}

main();
