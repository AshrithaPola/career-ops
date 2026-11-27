#!/usr/bin/env node
/**
 * verify-pdf.mjs — Rendered-PDF page-count check (pure Node, no poppler, no deps).
 *
 * Fills the one gap the markdown linters can't cover: lint-tailored-resume.mjs only
 * *estimates* page count from character heuristics. This reads the ACTUAL rendered PDF
 * and reports its real page count, so a resume that quietly spilled to a 3rd page in the
 * DOCX -> PDF render gets caught before it goes out.
 *
 * Page count is read two ways and reconciled (the larger wins): the /Count field on the
 * root page tree, and the number of /Type /Page objects. Works on the Word/LibreOffice
 * PDFs this pipeline produces (their page tree is not buried in object streams).
 *
 * Usage:
 *   node verify-pdf.mjs <file.pdf> [more.pdf ...]   # check one or many
 *   node verify-pdf.mjs output/*.pdf                # glob (shell-expanded)
 *   node verify-pdf.mjs <file.pdf> --max 2          # set page limit (default from config/resume-gates.json)
 *
 * Exit 0 = all within limit, 1 = at least one over the limit, 2 = bad invocation /
 * a PDF whose page count could not be determined.
 */

import fs from 'fs';

import { GATES } from './resume-gates.mjs';
const args = process.argv.slice(2);
const maxIdx = args.indexOf('--max');
const MAX_PAGES = maxIdx !== -1 ? parseInt(args[maxIdx + 1], 10) : GATES.max_pages;
const files = args.filter((a, i) => !a.startsWith('--') && !(maxIdx !== -1 && i === maxIdx + 1));

if (files.length === 0 || Number.isNaN(MAX_PAGES)) {
  console.error('Usage: node verify-pdf.mjs <file.pdf> [more.pdf ...] [--max N]');
  process.exit(2);
}

function pageCount(pdfPath) {
  const buf = fs.readFileSync(pdfPath, 'latin1');
  // 1) /Type /Page (but not /Pages) — one per page object when the tree is uncompressed.
  const byType = (buf.match(/\/Type\s*\/Page(?![s])/g) || []).length;
  // 2) /Count N on page-tree nodes — the root node's Count is the document total.
  const counts = (buf.match(/\/Count\s+(\d+)/g) || []).map(m => parseInt(m.match(/\d+/)[0], 10));
  const byCount = counts.length ? Math.max(...counts) : 0;
  const pages = Math.max(byType, byCount);
  return { pages, byType, byCount };
}

let anyOver = false;
let anyUnknown = false;

for (const f of files) {
  if (!fs.existsSync(f)) { console.log(`✗ ${f}: file not found`); anyUnknown = true; continue; }
  let r;
  try { r = pageCount(f); }
  catch (e) { console.log(`✗ ${f}: read error (${e.message})`); anyUnknown = true; continue; }

  if (r.pages === 0) {
    console.log(`? ${f}: could not determine page count (unusual PDF structure — check manually)`);
    anyUnknown = true;
    continue;
  }
  const over = r.pages > MAX_PAGES;
  if (over) anyOver = true;
  const icon = over ? '✗' : '✓';
  const note = over ? `  ← OVER limit of ${MAX_PAGES} (trim before sending)` : '';
  const disagree = r.byType && r.byCount && r.byType !== r.byCount ? `  [/Count=${r.byCount}, /Type/Page=${r.byType}]` : '';
  console.log(`${icon} ${f}: ${r.pages} page(s)${note}${disagree}`);
}

if (anyOver) process.exit(1);
if (anyUnknown) process.exit(2);
process.exit(0);
