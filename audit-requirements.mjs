#!/usr/bin/env node
/**
 * audit-requirements.mjs — enforce the Phase 0-1 requirements matrix (the anti-"lossy-parse" gate).
 *
 * This is the gate that makes "did I leave real, JD-relevant experience on the floor?" mechanically
 * checkable. It exists because a tailored resume can pass lint + JD-phrase-coverage + metric-traceability
 * and STILL miss a HARD requirement that has direct CV backing (the Opal IR/detection-rules miss), because
 * the parsed JD was lossy and the requirement->evidence matrix lived only in my head.
 *
 * It checks the MATRIX (a saved artifact) against the RAW JD and FAILS (exit 1) if:
 *   (A) COMPLETENESS — a JD requirement bullet has no matching matrix row (silent drop / lossy parse).
 *   (B) HARD RESOLUTION — a HARD row is unresolved:
 *         DIRECT / INFERABLE -> needs a non-empty Source AND Drafted = yes  (real evidence must land on the resume)
 *         GAP                -> needs Drafted = asked-no | asked-yes        (Phase 2 must have happened, not "pending")
 *   (C) NO-SOURCE-NO-BULLET — any Drafted = yes row with an empty Source.
 * NICE rows are advisory only (surfaced, never block). BOILERPLATE rows are always resolved (explicitly dropped).
 *
 * The matrix is a saved markdown table — see templates/requirements-matrix.template.md. One row per JD bullet:
 *   | # | Requirement | Tier | Bucket | Source | Drafted |
 *   Tier   ∈ HARD | NICE
 *   Bucket ∈ DIRECT | INFERABLE | GAP | BOILERPLATE
 *   Drafted∈ yes | no | pending | asked-yes | asked-no | n-a
 *
 * Usage: node audit-requirements.mjs <requirements-matrix.md> <raw-jd.md>
 */

import { readFileSync, existsSync } from 'node:fs';

const [matrixPath, jdPath] = process.argv.slice(2);
if (!matrixPath || !jdPath) {
  console.error('Usage: node audit-requirements.mjs <requirements-matrix.md> <raw-jd.md>');
  process.exit(2);
}
if (!existsSync(matrixPath)) {
  console.error(`\n❌ Requirements matrix MISSING: ${matrixPath}`);
  console.error('   Phase 0-1 not done. Build the matrix first (templates/requirements-matrix.template.md):');
  console.error('   one row per JD bullet -> Tier / Bucket / Source / Drafted. No matrix, no render.');
  process.exit(1);
}
if (!existsSync(jdPath)) { console.error(`\n❌ Raw JD missing: ${jdPath}`); process.exit(1); }

const STOP = new Set(('a an the and or of to in for with by then across each into at on that this from as is are was '
  + 'we you your our their will would can able strong deep hands experience years etc and/or a/b plus per via '
  + 'including include e.g i.e using use used both least one any all every other more most least using').split(/\s+/));
const norm = (s) => s.replace(/\*\*/g, '').replace(/`/g, '').replace(/<!--.*?-->/g, '').trim();
const words = (s) => norm(s).toLowerCase().replace(/[^a-z0-9+#./ ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
const overlap = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / Math.min(A.size, B.size); };

// ---- parse the matrix table ----
const rows = [];
for (const raw of readFileSync(matrixPath, 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line.startsWith('|')) continue;
  const cells = line.split('|').slice(1, -1).map((c) => c.trim());
  if (cells.length < 6) continue;
  if (/^#$|requirement/i.test(cells[1]) && /tier/i.test(cells[2])) continue; // header
  if (/^-+$/.test(cells[0].replace(/[:\s]/g, '-')) || cells.every((c) => /^[-: ]*$/.test(c))) continue; // separator
  const [num, req, tier, bucket, source, drafted] = cells;
  rows.push({ num, req, tier: tier.toUpperCase(), bucket: bucket.toUpperCase(), source, drafted: drafted.toLowerCase() });
}
if (!rows.length) { console.error(`\n❌ No data rows parsed from ${matrixPath} (expected a 6-column table).`); process.exit(1); }

// ---- extract JD requirement bullets ----
const SKIP_HDR = /(about|keywords|compensation|comp:|location|posted|level|company|overview)/i;
let jdReqs = [], curHdr = '';
for (const raw of readFileSync(jdPath, 'utf8').split('\n')) {
  const line = raw.trim();
  if (line.startsWith('#') || /^\*\*[A-Za-z].*:\*\*/.test(line)) { curHdr = line; continue; }
  if (/^[-*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
    if (SKIP_HDR.test(curHdr)) continue;
    const text = line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, '');
    if (words(text).length >= 2) jdReqs.push(text);
  }
}

// PLAIN-TEXT FALLBACK — a posting copied from a web page often has no "-" markers: each requirement is its own
// line under a header such as "What You'll Do :" or "What We're Looking For:". Only used when the marker scan
// finds too little, so bulleted JDs behave exactly as before. Raw JDs stay verbatim; no markers need adding.
const REQ_HDR = /^(?:what (?:you(?:['’]ll| will) (?:do|bring|need)|we(?:['’]re| are) looking for)|(?:key |core |your )?responsibilities|(?:(?:minimum|preferred|basic|required) )?(?:requirements|qualifications)|who you are|about you|nice[- ]to[- ]haves?|bonus points|in this role,? you(?: will|['’]ll))\s*:?$/i;
const END_HDR = /^(?:perks|benefits|compensation|salary|pay range|about|our |why |equal (?:opportunity|employment)|how to apply|apply\b)/i;
if (jdReqs.length < 4) {
  const plain = [];
  let inReqs = false;
  for (const raw of readFileSync(jdPath, 'utf8').split('\n')) {
    const line = raw.trim().replace(/\s+:$/, ':');
    if (!line) continue;
    if (REQ_HDR.test(line)) { inReqs = true; continue; }
    if (line.length <= 60 && (line.endsWith(':') || END_HDR.test(line))) { inReqs = false; continue; }
    const text = line.replace(/^[-*•]\s+/, '');
    if (inReqs && text.split(/\s+/).length >= 4) plain.push(text);
  }
  if (plain.length > jdReqs.length) jdReqs = plain;
}

// (A0) GARBLED / LOSSY-INTAKE FLOOR — a real JD always has several requirement bullets. Near-zero means the raw
// JD was truncated (extract-jd 8k cap), entity-garbled, or paraphrased away. A "clean" gate on a lossy JD is a
// FALSE pass (completeness is vacuously true with nothing to cover). Refuse rather than pass vacuously.
if (jdReqs.length < 4) {
  console.error(`\n❌ Only ${jdReqs.length} JD requirement bullet(s) parsed from ${jdPath} — likely a garbled / truncated / lossy JD. Re-fetch the FULL raw JD (verbatim) before rendering; do NOT trust a green gate on a thin JD.`);
  process.exit(1);
}

const fails = [];
const advisories = [];

// (A) completeness — every JD bullet must map to a matrix row
const rowWords = rows.map((r) => words(r.req));
const unmatched = [];
for (const jr of jdReqs) {
  const jw = words(jr);
  let best = 0;
  for (const rw of rowWords) { const o = overlap(jw, rw); if (o > best) best = o; }
  if (best < 0.34) unmatched.push(jr);
}
if (unmatched.length) {
  fails.push(`(A) COMPLETENESS — ${unmatched.length} JD requirement(s) have NO matrix row (lossy parse / silent drop):`);
  unmatched.forEach((u) => fails.push(`      • "${norm(u).slice(0, 90)}"`));
}

// (B) HARD resolution + (C) no-source-no-bullet
const RESOLVED_GAP = new Set(['asked-no', 'asked-yes']);
for (const r of rows) {
  const tag = `[#${r.num} ${r.bucket}/${r.tier}] "${norm(r.req).slice(0, 60)}"`;
  const hasSource = r.source && r.source !== '—' && r.source !== '-' && r.source.length > 1;
  // (C)
  if (r.drafted === 'yes' && !hasSource) fails.push(`(C) NO-SOURCE-NO-BULLET ${tag} — Drafted=yes but Source empty.`);
  // (B)
  if (r.tier === 'HARD') {
    if (r.bucket === 'DIRECT' || r.bucket === 'INFERABLE') {
      if (!hasSource) fails.push(`(B) UNRESOLVED HARD ${tag} — no Source (no source, no bullet).`);
      else if (r.drafted !== 'yes') fails.push(`(B) UNRESOLVED HARD ${tag} — real evidence exists (Source set) but Drafted=${r.drafted || 'blank'} (must be 'yes' or it's left off the resume).`);
    } else if (r.bucket === 'GAP') {
      if (!RESOLVED_GAP.has(r.drafted)) fails.push(`(B) UNRESOLVED HARD GAP ${tag} — Drafted=${r.drafted || 'blank'}; Phase 2 not done (need asked-yes / asked-no).`);
    }
  } else if (r.tier === 'NICE') {
    if ((r.bucket === 'DIRECT' || r.bucket === 'INFERABLE') && hasSource && r.drafted !== 'yes')
      advisories.push(`NICE not drafted ${tag} — real evidence available; include if page budget allows.`);
    if (r.bucket === 'GAP' && !RESOLVED_GAP.has(r.drafted))
      advisories.push(`NICE GAP not triaged ${tag} — optional, but consider asking.`);
  }
}

// ---- report ----
console.log(`\n🧭 Requirements matrix audit — ${matrixPath}`);
console.log(`   JD bullets: ${jdReqs.length} | matrix rows: ${rows.length} | HARD: ${rows.filter((r) => r.tier === 'HARD').length} | NICE: ${rows.filter((r) => r.tier === 'NICE').length}`);

if (advisories.length) {
  console.log(`   ⚠️  ${advisories.length} advisory:`);
  advisories.forEach((a) => console.log(`      ${a}`));
}
if (fails.length) {
  console.log(`\n   ❌ ${fails.filter((f) => f.startsWith('(')).length} blocking issue(s):`);
  fails.forEach((f) => console.log(`   ${f}`));
  console.log('\n   Fix: account for every JD bullet in the matrix; draft (Drafted=yes) every HARD requirement');
  console.log('   that has real CV backing; run Phase 2 for HARD GAPs. Never silently drop a real, relevant strength.');
  process.exit(1);
}
console.log('   ✅ Every JD requirement is triaged; every HARD requirement is sourced+drafted or asked. Nothing real left on the floor.');
process.exit(0);
