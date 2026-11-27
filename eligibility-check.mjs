#!/usr/bin/env node

/**
 * eligibility-check.mjs — Hard-gate JD against user's non-negotiable filters.
 *
 * Runs BEFORE scoring. If any hard gate trips, report exits with reason and
 * the caller skips evaluation entirely.
 *
 * Usage:
 *   node eligibility-check.mjs <jd.md>
 *   node eligibility-check.mjs --text "full JD text here"
 *   echo "<jd>" | node eligibility-check.mjs -
 *
 * Gates (default, tuned for security-engineering candidate profile):
 *   - Citizenship / Green Card / "must be US citizen"
 *   - Active security clearance (TS, SCI, Secret, Public Trust, etc.)
 *   - Experience requirement: 6+ years (5+ allowed)
 *   - Role level: Director / VP / Head of / Principal / Distinguished / Fellow
 *   - Role level: Staff / Lead (configurable — off by default)
 *
 * Override via config/profile.yml → eligibility:
 *   eligibility:
 *     max_years_required: 5
 *     block_levels: [director, vp, head of, principal, distinguished, fellow]
 *     block_citizenship: true
 *     block_clearance: true
 *
 * Output: JSON
 *   { verdict: "pass" | "fail", gates: [{name, tripped, reason?}] }
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DEFAULT_CONFIG = {
  block_citizenship: true,
  block_clearance: true,
  max_years_required: 5,
  block_levels: ['director', 'vp', 'vice president', 'head of', 'principal', 'distinguished', 'fellow'],
};

async function loadConfig() {
  const profilePath = resolve(getCareerOpsRoot(), 'config/profile.yml');
  if (!existsSync(profilePath)) return DEFAULT_CONFIG;
  try {
    const raw = await readFile(profilePath, 'utf-8');
    const section = raw.match(/^eligibility:\s*\n([\s\S]*?)(?=^\S|\Z)/m);
    if (!section) return DEFAULT_CONFIG;
    const body = section[1];
    const cfg = { ...DEFAULT_CONFIG };
    const numMatch = body.match(/max_years_required:\s*(\d+)/);
    if (numMatch) cfg.max_years_required = Number(numMatch[1]);
    const citMatch = body.match(/block_citizenship:\s*(true|false)/);
    if (citMatch) cfg.block_citizenship = citMatch[1] === 'true';
    const clrMatch = body.match(/block_clearance:\s*(true|false)/);
    if (clrMatch) cfg.block_clearance = clrMatch[1] === 'true';
    const levelsMatch = body.match(/block_levels:\s*\[(.*?)\]/s);
    if (levelsMatch) {
      cfg.block_levels = levelsMatch[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean);
    }
    return cfg;
  } catch {
    return DEFAULT_CONFIG;
  }
}

function checkCitizenship(text) {
  const patterns = [
    /must\s+be\s+(?:a\s+)?(?:us|u\.s\.|united\s+states)\s+citizen/i,
    /u\.?s\.?\s+citizenship\s+(?:is\s+)?required/i,
    /green\s+card\s+(?:holder|required)/i,
    /must\s+be\s+(?:authorized|eligible)\s+to\s+work\s+(?:in\s+the\s+)?(?:us|u\.s\.)\s+without\s+sponsorship/i,
    /no\s+(?:visa\s+)?sponsorship\s+(?:will\s+be\s+)?(?:offered|available|provided)/i,
    /citizens?\s+only/i,
  ];
  const hit = patterns.find(p => p.test(text));
  return hit ? `Citizenship/sponsorship gate matched: ${hit.toString().slice(0, 80)}` : null;
}

function checkClearance(text) {
  const patterns = [
    /\b(?:active|current)\s+(?:security\s+)?clearance/i,
    /\b(?:ts\/sci|top\s+secret|sci|secret\s+clearance|public\s+trust)\b/i,
    /\bclearance\s+(?:required|eligible|eligibility)/i,
    /\bability\s+to\s+(?:obtain|hold)\s+(?:a\s+)?(?:security\s+)?clearance/i,
    /\bpolygraph\s+(?:required|clearance)/i,
  ];
  const hit = patterns.find(p => p.test(text));
  return hit ? `Clearance gate matched: ${hit.toString().slice(0, 80)}` : null;
}

function checkYearsRequired(text, maxYears) {
  // BANDED RANGES first ("3-6 years") — the requirement is the LOW end (a candidate qualifies at the low
  // end of a band). Capture the low end, then BLANK the band out of the text so the single-number
  // "N years experience" pattern below can't re-grab the band's HIGH end (the documented false-FAIL that
  // dropped Digital Asset 3-7 / Rain 4-8 on a candidate who fits the low band).
  let scan = text;
  let bandLow = Infinity;
  for (const m of text.matchAll(/(\d+)\s*-\s*(\d+)\s*\+?\s*years?/gi)) {
    const lo = Number(m[1]);
    if (Number.isFinite(lo)) bandLow = Math.min(bandLow, lo);
    scan = scan.replace(m[0], ' ');
  }
  // Single-number requirements (evaluated on the band-stripped text).
  const patterns = [
    /(\d+)\+?\s*(?:\+\s*)?years?\s+(?:of\s+)?(?:relevant\s+|professional\s+|industry\s+)?experience/gi,
    /(?:minimum|at\s+least|no\s+less\s+than)\s+(\d+)\s*(?:\+)?\s*years?/gi,
  ];
  let highest = 0;
  for (const p of patterns) {
    for (const m of scan.matchAll(p)) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > highest) highest = n;
    }
  }
  // Effective requirement = the stricter of (band low-end) and (any separate single-number minimum).
  const effective = Math.max(bandLow === Infinity ? 0 : bandLow, highest);
  if (effective > maxYears) {
    return `Requires ${effective}+ years (user cap: ${maxYears}+)`;
  }
  return null;
}

function checkLevel(text, blockLevels) {
  // Check title line first (first 200 chars typically contains title).
  const head = text.slice(0, 500).toLowerCase();
  const body = text.toLowerCase();
  for (const level of blockLevels) {
    const re = new RegExp(`\\b${level.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (re.test(head)) return `Level "${level}" in title/head`;
    // Body match only if strongly asserted
    const strongRe = new RegExp(`(?:role|position|title|seeking)\\s+(?:a\\s+)?${level.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (strongRe.test(body)) return `Level "${level}" asserted in body`;
  }
  return null;
}

async function readInput() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: node eligibility-check.mjs <jd-file> | --text "..." | -');
    process.exit(2);
  }
  if (args[0] === '--text') return args.slice(1).join(' ');
  if (args[0] === '-') {
    return await new Promise((r) => {
      let data = '';
      process.stdin.on('data', (c) => { data += c; });
      process.stdin.on('end', () => r(data));
    });
  }
  return await readFile(resolve(args[0]), 'utf-8');
}

async function main() {
  const [config, text] = await Promise.all([loadConfig(), readInput()]);
  const gates = [];

  if (config.block_citizenship) {
    const reason = checkCitizenship(text);
    gates.push({ name: 'citizenship', tripped: !!reason, reason: reason || undefined });
  }
  if (config.block_clearance) {
    const reason = checkClearance(text);
    gates.push({ name: 'clearance', tripped: !!reason, reason: reason || undefined });
  }
  const yearReason = checkYearsRequired(text, config.max_years_required);
  gates.push({ name: 'years-required', tripped: !!yearReason, reason: yearReason || undefined });

  const levelReason = checkLevel(text, config.block_levels);
  gates.push({ name: 'level', tripped: !!levelReason, reason: levelReason || undefined });

  const failed = gates.find(g => g.tripped);
  const verdict = failed ? 'fail' : 'pass';
  const out = { verdict, gates, config_used: config };
  console.log(JSON.stringify(out, null, 2));
  process.exit(verdict === 'pass' ? 0 : 1);
}

main().catch((e) => {
  console.error(JSON.stringify({ verdict: 'error', error: e.message }));
  process.exit(2);
});
