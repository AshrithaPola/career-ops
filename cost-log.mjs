#!/usr/bin/env node

/**
 * cost-log.mjs — Append-only ledger of token/$ spend per career-ops operation.
 *
 * Why: without this, users have zero visibility into how much a job search costs.
 * Modes (oferta, pdf, scan, batch) append a row after each run. Weekly rollup
 * in tracker mode surfaces spend-per-role and spend-per-callback.
 *
 * Usage:
 *   node cost-log.mjs append --mode=oferta --role="Acme PM" --input-tokens=12000 --output-tokens=3000
 *   node cost-log.mjs append --mode=pdf    --role="Acme PM" --usd=0.42
 *   node cost-log.mjs rollup [--days=7]
 *   node cost-log.mjs rollup --json
 *
 * TSV schema (data/cost-log.tsv), append-only:
 *   date  mode  role  input_tokens  output_tokens  usd  model  notes
 *
 * USD is computed from tokens if not supplied, using a small price table.
 */

import { readFile, writeFile, appendFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOG_PATH = resolve(getCareerOpsRoot(), 'data/cost-log.tsv');
const HEADER = ['date', 'mode', 'role', 'input_tokens', 'output_tokens', 'usd', 'model', 'notes'].join('\t');

// Rough public pricing per 1M tokens. Update as needed.
const PRICE_PER_MTOK = {
  'claude-opus-4-7':    { in: 15.00, out: 75.00 },
  'claude-sonnet-4-6':  { in:  3.00, out: 15.00 },
  'claude-haiku-4-5':   { in:  0.80, out:  4.00 },
};

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) { out[m[1]] = m[2]; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
    }
  }
  return out;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function escapeField(s) {
  return String(s ?? '').replace(/[\t\n\r]/g, ' ').trim();
}

async function ensureHeader() {
  if (!existsSync(LOG_PATH)) {
    await writeFile(LOG_PATH, HEADER + '\n', 'utf-8');
  }
}

function calcUsd({ model, input_tokens = 0, output_tokens = 0 }) {
  const price = PRICE_PER_MTOK[model];
  if (!price) return 0;
  return ((input_tokens / 1e6) * price.in) + ((output_tokens / 1e6) * price.out);
}

async function appendRow(flags) {
  await ensureHeader();
  const model = flags.model || 'claude-opus-4-7';
  const input_tokens = Number(flags['input-tokens'] || 0);
  const output_tokens = Number(flags['output-tokens'] || 0);
  const usd = flags.usd != null ? Number(flags.usd) : calcUsd({ model, input_tokens, output_tokens });
  const row = [
    flags.date || today(),
    flags.mode || 'unknown',
    flags.role || '',
    input_tokens,
    output_tokens,
    usd.toFixed(4),
    model,
    flags.notes || '',
  ].map(escapeField).join('\t');
  await appendFile(LOG_PATH, row + '\n', 'utf-8');
  console.log(`logged: ${row}`);
}

async function readLog() {
  if (!existsSync(LOG_PATH)) return [];
  const raw = await readFile(LOG_PATH, 'utf-8');
  const lines = raw.split('\n').filter(Boolean);
  if (!lines.length) return [];
  const [head, ...rest] = lines;
  const keys = head.split('\t');
  return rest.map((line) => {
    const fields = line.split('\t');
    const o = {};
    keys.forEach((k, i) => { o[k] = fields[i] ?? ''; });
    o.input_tokens = Number(o.input_tokens || 0);
    o.output_tokens = Number(o.output_tokens || 0);
    o.usd = Number(o.usd || 0);
    return o;
  });
}

async function rollup(flags) {
  const days = Number(flags.days || 7);
  const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const rows = (await readLog()).filter((r) => r.date >= since);

  const byMode = {};
  const byRole = {};
  let totalUsd = 0;
  let totalIn = 0;
  let totalOut = 0;

  for (const r of rows) {
    totalUsd += r.usd;
    totalIn += r.input_tokens;
    totalOut += r.output_tokens;
    byMode[r.mode] = (byMode[r.mode] || 0) + r.usd;
    if (r.role) byRole[r.role] = (byRole[r.role] || 0) + r.usd;
  }

  const topRoles = Object.entries(byRole).sort((a, b) => b[1] - a[1]).slice(0, 10);

  const summary = {
    window_days: days,
    since,
    rows: rows.length,
    total_usd: Number(totalUsd.toFixed(4)),
    total_input_tokens: totalIn,
    total_output_tokens: totalOut,
    by_mode: Object.fromEntries(Object.entries(byMode).map(([k, v]) => [k, Number(v.toFixed(4))])),
    top_roles: topRoles.map(([r, u]) => ({ role: r, usd: Number(u.toFixed(4)) })),
  };

  if (flags.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(`Cost rollup — last ${days} days (since ${since})`);
  console.log(`  rows:           ${summary.rows}`);
  console.log(`  total spend:    $${summary.total_usd.toFixed(2)}`);
  console.log(`  input tokens:   ${summary.total_input_tokens.toLocaleString()}`);
  console.log(`  output tokens:  ${summary.total_output_tokens.toLocaleString()}`);
  console.log(`  by mode:`);
  for (const [m, u] of Object.entries(summary.by_mode).sort((a, b) => b[1] - a[1])) {
    console.log(`    ${m.padEnd(14)} $${u.toFixed(2)}`);
  }
  if (topRoles.length) {
    console.log(`  top roles:`);
    for (const { role, usd } of summary.top_roles) {
      console.log(`    $${usd.toFixed(2).padEnd(6)} ${role}`);
    }
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (cmd === 'append') return appendRow(flags);
  if (cmd === 'rollup') return rollup(flags);
  console.error('usage: cost-log.mjs <append|rollup> [flags]');
  process.exit(2);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
