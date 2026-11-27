#!/usr/bin/env node

/**
 * wip-cap.mjs — Work-in-progress cap enforcement for the pipeline.
 *
 * Counts active pipeline entries and enforces a user-configurable cap so
 * that the user doesn't accumulate more queued work than they can close.
 *
 * Active = anything in data/pipeline.md marked:
 *   - [ ]     fresh, not yet evaluated
 *   - [→]     evaluated, queued for generation (full-time)
 *   - [→C]    evaluated, queued for generation (contract)
 *   - [→M]    evaluated, master-resume-only (Amazon/MS/Google)
 *   - [!]     JD fetch failed, awaiting manual retry
 *
 * Not counted:
 *   - [x] / [xC]  complete
 *   - [~]         deduped / skipped / expired
 *
 * Usage:
 *   node wip-cap.mjs                  # report current count vs cap
 *   node wip-cap.mjs --json           # JSON output
 *   node wip-cap.mjs --can-promote    # exit 0 if under cap, 1 if at/over
 *
 * Cap source: config/profile.yml → pipeline.active_cap (default 20).
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DEFAULT_CAP = 20;
const ACTIVE_MARKERS = ['[ ]', '[→]', '[→C]', '[→M]', '[!]'];
const INACTIVE_MARKERS = ['[x]', '[xC]', '[~]'];

async function loadCap() {
  const profilePath = resolve(getCareerOpsRoot(), 'config/profile.yml');
  if (!existsSync(profilePath)) return DEFAULT_CAP;
  try {
    const raw = await readFile(profilePath, 'utf-8');
    const m = raw.match(/^pipeline:\s*\n(?:\s{2}.*\n)*\s{2}active_cap:\s*(\d+)/m);
    if (m) return Number(m[1]);
    return DEFAULT_CAP;
  } catch {
    return DEFAULT_CAP;
  }
}

async function countActive() {
  const path = resolve(getCareerOpsRoot(), 'data/pipeline.md');
  if (!existsSync(path)) return { total: 0, breakdown: {} };
  const raw = await readFile(path, 'utf-8');
  const lines = raw.split('\n');

  const counts = { '[ ]': 0, '[→]': 0, '[→C]': 0, '[→M]': 0, '[!]': 0, '[x]': 0, '[xC]': 0, '[~]': 0 };

  for (const line of lines) {
    // Find first checkbox-like token after "- "
    const m = line.match(/^\s*-\s*(\[[^\]]*\])/);
    if (!m) continue;
    const token = m[1].replace(/\s+/g, ' ');
    if (counts[token] !== undefined) counts[token] += 1;
  }

  const active = ACTIVE_MARKERS.reduce((s, k) => s + counts[k], 0);
  const done = INACTIVE_MARKERS.reduce((s, k) => s + counts[k], 0);
  return { active, done, breakdown: counts };
}

async function main() {
  const flags = new Set(process.argv.slice(2));
  const cap = await loadCap();
  const { active, done, breakdown } = await countActive();
  const underCap = active < cap;
  const slotsLeft = Math.max(0, cap - active);

  if (flags.has('--can-promote')) {
    process.exit(underCap ? 0 : 1);
  }

  const result = { cap, active, done, slotsLeft, underCap, breakdown };
  if (flags.has('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`WIP cap: ${active}/${cap} active (${slotsLeft} slot${slotsLeft === 1 ? '' : 's'} left)`);
  console.log(`Breakdown:`);
  for (const [k, v] of Object.entries(breakdown)) {
    if (v > 0) console.log(`  ${k.padEnd(6)} ${v}`);
  }
  if (!underCap) {
    console.log(`\nAt or over cap. New WARM roles should backlog with "WARM {score} — backlogged" tag until a slot frees.`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(2);
});
