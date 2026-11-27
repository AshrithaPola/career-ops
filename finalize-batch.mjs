#!/usr/bin/env node
/*
 * finalize-batch.mjs — mandatory resume quality gate.
 *
 * Purpose: make the discipline floor NON-OPTIONAL. For every recently-built tailored
 * resume it verifies:
 *   (1) `check-resume --strict` = all HARD gates green
 *   (2) NO single-bullet blocks (2-bullets/block — only an ADVISORY lint warning otherwise)
 *   (3) rendered PDF <= max_pages (config/resume-gates.json)
 *   (4) a resolved + FRESH `output/<dir>/review.md` — the JUDGMENT floor: an independent
 *       review ran, is marked SHIP-CLEAN|FIXES-APPLIED, and POST-DATES the latest .md edit
 *       (added 2026-07-02; freshness so a post-review tweak forces a re-review). Covers what
 *       the mechanical gates can't measure (honesty, register/strength, PDF read) — see
 *       modes/_definition_of_done.md.
 *
 * Dual use:
 *   - Run by hand during a build:   node finalize-batch.mjs
 *   - Run automatically as a Stop hook (see .claude/hooks/resume-strict-gate.sh):
 *       exit 2 + reason on failure → blocks the turn from ending until fixed.
 *
 * Scope control (so it's quiet on normal turns):
 *   - Only considers resumes whose tailored-*.md was modified in the last RECENCY_HRS.
 *   - Skips a resume whose output/<dir>/.strict-ok marker is newer than its .md
 *     (already passed, unchanged) — and writes that marker on a pass.
 *
 * JD pairing (most reliable → least):
 *   1. output/<dir>/jd.path  (one line: the jds/<slug>.md path)  ← preferred; build writes it
 *   2. fuzzy: jds/<slug>.md whose filename shares the dir's leading token(s)
 *   If unresolvable → SKIP with a warning (never block on an un-pairable dir).
 */
import { execSync } from 'node:child_process';
import { GATES } from './resume-gates.mjs';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, utimesSync, closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { getCareerOpsRoot } from './path-resolver.mjs';

const ROOT = process.cwd();
const RECENCY_HRS = 48;
const now = Date.now();

function mtime(p) { try { return statSync(p).mtimeMs; } catch { return 0; } }
function touch(p) { try { const fd = openSync(p, 'w'); closeSync(fd); } catch {} }

// --- discover resume dirs ---
const outDir = join(getCareerOpsRoot(), 'output');
let dirs = [];
try { dirs = readdirSync(outDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { process.exit(0); }

const jdsDir = join(getCareerOpsRoot(), 'jds');
let jdFiles = [];
try { jdFiles = readdirSync(jdsDir).filter(f => f.endsWith('.md')); } catch {}

// Companies already in a terminal tracker state (shipped). A gate catches issues BEFORE shipping — a resume
// already submitted has nothing to fix, so the gate must not perpetually block on it. Only exempts dirs with
// NO jd.path (a current build always writes jd.path, so it is never grandfathered). Added 2026-07-02 alongside
// the fail-closed JD-resolution fix, so legacy un-gated-but-shipped resumes don't brick every turn.
const TERMINAL = /(applied|responded|interview|offer|rejected|discarded|skip|master resume)/i;
const shippedTokens = new Set();
try {
  for (const line of readFileSync(join(getCareerOpsRoot(), 'data/applications.md'), 'utf8').split('\n')) {
    const c = line.split('|').map(x => x.trim());
    if (c.length < 8) continue;
    if (c[3] && TERMINAL.test(c[6] || '')) shippedTokens.add(c[3].toLowerCase().replace(/[^a-z0-9]/g, ''));
  }
} catch {}
function isShipped(dir) {
  const token = (dir.split('-')[0] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!token) return false;
  for (const c of shippedTokens) if (c && (c.startsWith(token) || token.startsWith(c))) return true;
  return false;
}

function resolveJD(dir) {
  const ptr = join(outDir, dir, 'jd.path');
  if (existsSync(ptr)) {
    const p = readFileSync(ptr, 'utf8').trim();
    if (p && existsSync(join(ROOT, p))) return p;
  }
  // exact filename match: jds/<dir>.md — the obvious pairing, tried BEFORE fuzzy. Its absence is what let
  // 2-JD-company resumes (abbvie, qualcomm) resolve to null and be skipped/ungated forever (added 2026-07-02).
  if (existsSync(join(ROOT, `jds/${dir}.md`))) return `jds/${dir}.md`;
  // fuzzy: leading token(s) of the dir vs jd filename
  const tokens = dir.split('-');
  for (let n = Math.min(2, tokens.length); n >= 1; n--) {
    const prefix = tokens.slice(0, n).join('-');
    const hits = jdFiles.filter(f => f.startsWith(tokens[0]) && f.replace('.md','').includes(prefix.split('-')[0]));
    if (hits.length === 1) return `jds/${hits[0]}`;
  }
  const firstTokHits = jdFiles.filter(f => f.startsWith(tokens[0]));
  if (firstTokHits.length === 1) return `jds/${firstTokHits[0]}`;
  return null;
}

function singleBulletBlocks(md) {
  // a "### " block = the header + its "- " bullets up to the next ### or ## header.
  const lines = md.split('\n');
  const offenders = [];
  let header = null, count = 0;
  const flush = () => { if (header && count <= 1) offenders.push(`${header} (${count} bullet)`); };  // <=1 catches a render-dropped 0-bullet block, not just single-bullet
  for (const ln of lines) {
    if (ln.startsWith('### ')) { flush(); header = ln.slice(4).trim(); count = 0; }
    else if (ln.startsWith('## ')) { flush(); header = null; count = 0; }
    else if (/^- /.test(ln)) count++;
  }
  flush();
  return offenders;
}

const failures = [];
const skipped = [];
let checked = 0;

for (const dir of dirs) {
  const md = join(outDir, dir, `tailored-${dir}.md`);
  if (!existsSync(md)) continue;
  const mMd = mtime(md);
  // A PDF rendered after the .md (e.g. render was down at edit time) must also pull the
  // resume back into scope and re-trigger the gate — the page check only runs once a PDF
  // exists, so a resume that passed --strict BEFORE its PDF existed would otherwise ship
  // un-page-checked. Use the newest of (.md, any .pdf) for both recency and the marker compare.
  let newestPdf = 0;
  try { for (const f of readdirSync(join(outDir, dir))) if (f.endsWith('.pdf')) newestPdf = Math.max(newestPdf, mtime(join(outDir, dir, f))); } catch {}
  const newest = Math.max(mMd, newestPdf);
  if ((now - newest) / 3600000 > RECENCY_HRS) continue;        // not recent → out of scope
  const marker = join(outDir, dir, '.strict-ok');
  if (mtime(marker) >= newest) continue;                       // passed AND nothing newer (md or pdf)

  // GRANDFATHER already-shipped legacy resumes (no jd.path + company already in a terminal tracker state):
  // nothing to fix on a submitted resume — enforce on FUTURE builds, never re-gate past/submitted ones.
  if (!existsSync(join(outDir, dir, 'jd.path')) && isShipped(dir)) { skipped.push(`${dir} (already shipped — grandfathered, not re-gated)`); continue; }

  const jd = resolveJD(dir);
  // FAIL-CLOSED (2026-07-02): a recent resume whose JD can't be resolved is BLOCKED, not silently skipped.
  // Skipping is what exempted 2-JD companies from the "mandatory" gate entirely.
  if (!jd) { failures.push({ dir, problems: [`could not resolve JD — write output/${dir}/jd.path (one line: the jds/<slug>.md path), or name the JD jds/${dir}.md`] }); continue; }

  checked++;
  const problems = [];

  // (1) --strict
  let out = '';
  try { out = execSync(`node check-resume.mjs "output/${dir}/tailored-${dir}.md" "${jd}" --strict 2>&1`, { cwd: ROOT, encoding: 'utf8' }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  if (!/All hard gates pass/.test(out)) problems.push('check-resume --strict NOT green');

  // (2) single-bullet blocks
  const offenders = singleBulletBlocks(readFileSync(md, 'utf8'));
  if (offenders.length) problems.push(`single-bullet block(s): ${offenders.join(' | ')}`);

  // (3) render integrity. A resume is NOT done until it renders — require a PDF NEWER than the .md.
  // (The gate used to run the page check only IF a pdf existed, so a resume with NO rendered PDF — a
  //  crashed/skipped Word convert, or an edit after the last render — passed silently. Added 2026-07-02.)
  // NOTE: verify-pdf.mjs EXITS NON-ZERO over the page limit, so read its output from the thrown error too.
  try {
    const pdfs = readdirSync(join(outDir, dir)).filter(f => f.endsWith('.pdf'));
    const freshPdf = pdfs.find(f => mtime(join(outDir, dir, f)) >= mMd);   // require a PDF that post-dates the .md
    if (!freshPdf) {
      problems.push('no rendered PDF newer than the .md — render it via modes/latex.md or modes/pdf.md; a resume is not done until it renders');
    } else {
      // page count must be <= max_pages (config/resume-gates.json). Fail closed: an unreadable
      // page count is a problem, never a silent pass. The PDF lives under the data root (outDir).
      let pout = '';
      try { pout = execSync(`node verify-pdf.mjs "${join(outDir, dir, freshPdf)}" 2>&1`, { cwd: ROOT, encoding: 'utf8' }); }
      catch (e) { pout = (e.stdout || '') + (e.stderr || ''); }
      const m = pout.match(/(\d+)\s*page/i);
      if (!m) problems.push(`could not read the page count of ${freshPdf} (verify-pdf: ${pout.trim().split('\n')[0] || 'no output'})`);
      else if (parseInt(m[1], 10) > GATES.max_pages) problems.push(`${m[1]} pages (>${GATES.max_pages})`);
    }
  } catch {}

  // (4) independent-review artifact (JUDGMENT floor — promoted from Tier-4 memory to an enforced
  // gate 2026-07-02, per the "rules in place but not followed" meta-pattern). The mechanical gates
  // can't measure honesty/register/strength/PDF-read, so require a recorded review instead:
  // output/<dir>/review.md must exist and end its verdict as SHIP-CLEAN or FIXES-APPLIED.
  // See modes/_definition_of_done.md for what the review must cover. Fail-safe: never throws.
  try {
    const rvPath = join(outDir, dir, 'review.md');
    if (!existsSync(rvPath)) {
      problems.push(`missing independent review (write output/${dir}/review.md — see modes/_definition_of_done.md)`);
    } else {
      const rv = readFileSync(rvPath, 'utf8');
      // STRUCTURED (2026-07-02): the review must NAME all 4 lenses AND reference the rendered page count —
      // makes a one-line rubber-stamp fail (the gate can't prove independence, but it can require the shape).
      const structured = /missing.?exp/i.test(rv) && /generic.?templated/i.test(rv)
        && /honesty.?attribution/i.test(rv) && /hiring.?manager/i.test(rv) && /(\d+\s*(pp|pages))|verify-pdf/i.test(rv);
      if (!/VERDICT:\s*(SHIP-CLEAN|FIXES-APPLIED|RESOLVED)/i.test(rv)) {
        problems.push(`review not resolved (output/${dir}/review.md needs a VERDICT: SHIP-CLEAN|FIXES-APPLIED line)`);
      } else if (mtime(rvPath) < mMd) {
        problems.push(`review is STALE (output/${dir}/review.md predates the latest edit to tailored-${dir}.md — re-review, then rewrite review.md AFTER the final edit)`);
      } else if (!structured) {
        problems.push(`review not STRUCTURED (output/${dir}/review.md must name all 4 lenses — missing-experience / generic-templated / honesty-attribution / hiring-manager — AND reference the rendered page count; a bare VERDICT line is a rubber-stamp)`);
      }
    }
  } catch { /* fail-safe: a read error must not crash the gate (fail-open, never brick a turn) */ }

  if (problems.length) failures.push({ dir, problems });
  else touch(marker);
}

if (skipped.length) {
  process.stderr.write(`\n[finalize-batch] ⚠️ skipped (JD unresolved): \n  - ${skipped.join('\n  - ')}\n`);
}

if (failures.length) {
  let msg = `\n[finalize-batch] ❌ ${failures.length} resume(s) NOT at standard — fix before finishing:\n`;
  for (const f of failures) msg += `  • ${f.dir}: ${f.problems.join('; ')}\n`;
  msg += `Definition of done: modes/_definition_of_done.md. Run: node finalize-batch.mjs (after fixing) to re-verify.\n`;
  process.stderr.write(msg);
  process.exit(2);   // exit 2 → Stop hook blocks the turn from ending
}

if (checked) process.stdout.write(`[finalize-batch] ✅ ${checked} resume(s) verified: --strict green + no single-bullet blocks + independent review recorded.\n`);
process.exit(0);
