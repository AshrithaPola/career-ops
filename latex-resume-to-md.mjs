#!/usr/bin/env node
/**
 * latex-resume-to-md.mjs: convert a resumeSubheading-family LaTeX resume to markdown, copying every fact as-is.
 *
 * Usage:
 *   node latex-resume-to-md.mjs <resume.tex> [--mode cv|lint] [--header "<line>"] [--out <file.md>]
 *
 *   --mode cv    cv.md shape (### Title | Company | Dates | Location; ## Skills). Use it to generate cv.md from a
 *                base-resume.tex bullet pool.
 *   --mode lint  the markdown the resume gates read (default; check-resume.mjs uses this for a .tex input).
 *   --header     replaces the contact line under the name (e.g. to leave the phone number out of cv.md).
 * Prints a per-section heading and bullet summary to stderr.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseLatexResume, renderMarkdown } from './lib/latex-resume-md.mjs';

const USAGE = 'Usage: node latex-resume-to-md.mjs <resume.tex> [--mode cv|lint] [--header "<line>"] [--out <file.md>]';
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return undefined; const v = args[i + 1]; if (!v || v.startsWith('--')) { console.error(`${n} needs a value\n${USAGE}`); process.exit(2); } args.splice(i, 2); return v; };
const mode = flag('--mode') || 'lint';
const header = flag('--header');
const out = flag('--out');
const unknown = args.filter((a) => a.startsWith('--'));
if (unknown.length || args.length !== 1 || !['cv', 'lint'].includes(mode)) { console.error(USAGE); process.exit(2); }

const parsed = parseLatexResume(readFileSync(args[0], 'utf8'));
const md = renderMarkdown(parsed, { mode, header });
if (out) writeFileSync(out, md); else process.stdout.write(md);

for (const s of parsed.sections) {
  const n = s.kind === 'entries' ? s.entries.reduce((a, e) => a + e.bullets.length, 0) : s.kind === 'lines' ? s.lines.length : 1;
  console.error(`${s.name}: ${s.kind === 'entries' ? `${s.entries.length} entries, ${n} bullets` : s.kind === 'lines' ? `${n} lines` : 'paragraph'}`);
  if (s.kind === 'entries') for (const e of s.entries) console.error(`   ${e.kind === 'sub' ? `${e.role} | ${e.org}` : e.name}: ${e.bullets.length}`);
}
