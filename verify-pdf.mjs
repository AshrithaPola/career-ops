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
 * root page tree, and the number of /Type /Page objects. When the page tree sits inside
 * Flate-compressed object streams (LaTeX engines via xdvipdfmx), the streams are
 * inflated with Node's zlib and scanned too.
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
import zlib from 'zlib';

import { GATES } from './resume-gates.mjs';
const args = process.argv.slice(2);
const maxIdx = args.indexOf('--max');
const MAX_PAGES = maxIdx !== -1 ? parseInt(args[maxIdx + 1], 10) : GATES.max_pages;
const files = args.filter((a, i) => !a.startsWith('--') && !(maxIdx !== -1 && i === maxIdx + 1));

if (files.length === 0 || Number.isNaN(MAX_PAGES)) {
  console.error('Usage: node verify-pdf.mjs <file.pdf> [more.pdf ...] [--max N]');
  process.exit(2);
}

/**
 * /Count values that belong to page-tree nodes (/Type /Pages) only. Other dictionaries carry a
 * /Count too: the document outline (hyperref writes one bookmark per \section, so a 1-page resume
 * with 5 sections has an outline /Count 5), which must not be read as a page count.
 * Walks << >> nesting so each key is attributed to its own dictionary; skips (literal strings).
 */
function pageTreeCounts(text) {
  const counts = [];
  const stack = [];
  const typeRe = /\/Type\s*\/(\w+)/y;
  const countRe = /\/Count\s+(-?\d+)/y;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') { // literal string: skip to the matching ")" (balanced, with \ escapes)
      let depth = 1;
      for (i++; i < text.length && depth > 0; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
      }
      i--;
      continue;
    }
    if (c === '<' && text[i + 1] === '<') { stack.push({ type: null, count: null }); i++; continue; }
    if (c === '>' && text[i + 1] === '>') {
      const d = stack.pop();
      if (d && d.type === 'Pages' && d.count !== null) counts.push(Math.abs(d.count));
      i++;
      continue;
    }
    if (c === '/' && stack.length) {
      const top = stack[stack.length - 1];
      typeRe.lastIndex = i; countRe.lastIndex = i;
      const t = typeRe.exec(text);
      if (t) { top.type = t[1]; i = typeRe.lastIndex - 1; continue; }
      const n = countRe.exec(text);
      if (n) { top.count = parseInt(n[1], 10); i = countRe.lastIndex - 1; continue; }
    }
  }
  return counts;
}

function countIn(text) {
  // 1) /Type /Page (but not /Pages) — one per page object when the tree is uncompressed.
  const byType = (text.match(/\/Type\s*\/Page(?![s])/g) || []).length;
  // 2) /Count N on page-tree nodes (/Type /Pages) — the root node's Count is the document total.
  const counts = pageTreeCounts(text);
  const byCount = counts.length ? Math.max(...counts) : 0;
  return { pages: Math.max(byType, byCount), byType, byCount };
}

// PDF 1.5+ writers (LaTeX engines via xdvipdfmx, any writer using object streams) put the page
// tree inside Flate-compressed object streams, where the raw-byte scan finds nothing.
// Inflate every stream and scan the decoded text as well.
function inflatedText(raw) {
  const out = [];
  const text = raw.toString('latin1');
  const re = /(?<!end)stream\r?\n/g; // never match the "stream" inside "endstream"
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf('endstream', start);
    if (end < 0) break;
    try {
      // SYNC_FLUSH tolerates the EOL bytes some writers leave before "endstream".
      out.push(zlib.inflateSync(raw.subarray(start, end), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'));
    } catch { /* not Flate (fonts, images) — skip */ }
    re.lastIndex = end + 'endstream'.length;
  }
  return out.join('\n');
}

function pageCount(pdfPath) {
  const raw = fs.readFileSync(pdfPath);
  const plain = countIn(raw.toString('latin1'));
  if (plain.pages > 0) return plain;
  return countIn(inflatedText(raw));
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
