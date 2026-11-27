#!/usr/bin/env node
/**
 * estimate-pages.mjs — predict the rendered PDF page count from the tailored markdown,
 * BEFORE rendering, so the content stage can trim-to-fit and we render exactly once.
 *
 * It is an ESTIMATE (Calibri 10pt line-wrap + per-element overhead), calibrated against
 * already-rendered resumes. Good to ~±0.15 page — reliable for "clearly over" vs "clearly
 * fine," weaker exactly at the page boundary (where one corrective render may still happen).
 * ADVISORY: never blocks; prints estimate + a verdict vs --max (default 2).
 *
 * Usage: node estimate-pages.mjs <tailored.md> [--max 2|3]
 */

import { readFileSync } from 'node:fs';

import { GATES } from './resume-gates.mjs';
const args = process.argv.slice(2);
const maxIdx = args.indexOf('--max');
const MAX = maxIdx !== -1 ? parseFloat(args[maxIdx + 1]) : GATES.max_pages;
const file = args.filter((a) => !a.startsWith('--') && a !== String(MAX))[0];
if (!file) { console.error('Usage: node estimate-pages.mjs <tailored.md> [--max 2|3]'); process.exit(2); }

// --- calibrated constants (tuned to the rust-hairline Calibri 10pt template) ---
const CHARS_PER_LINE = 122;   // body bullet wrap width
const LINES_PER_PAGE = 58;    // usable text lines per US-letter page (calibrated: 117-line 2-pagers → ~2.0)
const COST = { contact: 3, section: 2, roleHeader: 1, dates: 1, srHeader: 1, blank: 0 };
const SKILLS_2COL = 0.6;      // 2-column skills block packs ~60% of single-column height

const strip = (s) => s.replace(/<!--.*?-->/g, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
const wrap = (s) => Math.max(1, Math.ceil(strip(s).length / CHARS_PER_LINE));

const lines = readFileSync(file, 'utf8').split('\n');
let total = COST.contact;
let section = '';
let skillsChars = 0;

for (const raw of lines) {
  const line = raw.trim();
  if (!line || line.startsWith('<!--')) continue;
  if (line.startsWith('# ')) continue;                          // title comment line (not rendered)
  if (line.startsWith('## ')) { section = line.slice(3).toUpperCase(); total += COST.section; continue; }
  if (line.startsWith('### ')) { total += section.includes('RESEARCH') ? COST.srHeader : COST.roleHeader; continue; }
  if (/^\*\*[A-Z][a-z]{2}\s/.test(line) || /^\*\*\w+\s\d{4}/.test(line)) { total += COST.dates; continue; } // **Mon YYYY - ...**
  if (line.startsWith('- ')) { total += wrap(line.slice(2)); continue; }
  if (section.includes('SKILL') && line.startsWith('**')) { skillsChars += strip(line).length; continue; }
  // remaining prose: summary paragraph, education, coursework
  total += wrap(line);
}
total += Math.ceil((skillsChars / CHARS_PER_LINE) * SKILLS_2COL);

const pages = total / LINES_PER_PAGE;
const over = pages > MAX + 0.08; // small boundary tolerance
const linesOver = Math.max(0, Math.ceil((pages - MAX) * LINES_PER_PAGE));

console.log(`\n📏 Page estimate — ${file}`);
console.log(`   ~${total} rendered lines  →  ~${pages.toFixed(2)} pages  (target ≤ ${MAX})`);
if (over) {
  console.log(`   ⚠️  Likely OVER by ~${linesOver} line(s) (~${(pages - MAX).toFixed(2)} page). Trim the lowest-JD-priority WHOLE bullet(s) before render.`);
} else if (pages > MAX - 0.12) {
  console.log(`   ◐ Right at the boundary (~${pages.toFixed(2)}). Likely fits; one corrective render may still be needed.`);
} else {
  // THIN check: content spills past a page boundary but under-fills the final page → sparse, unbalanced
  // trailing page (the 2026-06-26 Black Duck miss — "comfortably within 2" hid a half-empty page 2).
  const lastPageFill = pages - Math.floor(pages); // fraction of the final page actually used
  if (pages > 1.12 && lastPageFill > 0.001 && lastPageFill < 0.5) {
    const pct = Math.round(lastPageFill * 100);
    console.log(`   ⚠️  THIN: spills onto page ${Math.ceil(pages)} but fills only ~${pct}% of it — the last page will look sparse/unbalanced.`);
    console.log(`      Fix: tighten to a strong single-page feel, OR enrich with relevant content (a JD-aligned project/bullet/3rd bullet on a thin block) to fill the page. Don't ship a half-empty trailing page.`);
  } else {
    console.log(`   ✅ Comfortably within ${MAX} pages — render once.`);
  }
}
console.log('   (estimate, ~±0.15 page; verify-pdf is the post-render source of truth)');
process.exit(0); // advisory — never blocks
