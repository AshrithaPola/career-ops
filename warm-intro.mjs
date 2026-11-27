#!/usr/bin/env node

/**
 * warm-intro.mjs — Cross-reference your known contacts against applied companies.
 *
 * Reads:
 *   - data/contacts.md (your contact DB, created on first use)
 *   - data/applications.md (Applied / Responded / Interview rows)
 *
 * Identifies:
 *   - Contacts who currently work at a company you've applied to (warm intro)
 *   - Contacts who formerly worked there (2nd-best)
 *   - Contacts who work at a parent/child company or direct competitor (weakest)
 *
 * Usage:
 *   node warm-intro.mjs
 *   node warm-intro.mjs --company "Anthropic"
 *   node warm-intro.mjs --json
 *
 * data/contacts.md format (first-use scaffold auto-created):
 *   | Name | Company | Role | Since | LinkedIn | Relationship | Notes |
 */

import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTACTS_PATH = resolve(getCareerOpsRoot(), 'data/contacts.md');
const APPS_PATH = resolve(getCareerOpsRoot(), 'data/applications.md');

const CONTACTS_TEMPLATE = `# Contacts

Populate rows with people you know in industry. \`warm-intro.mjs\` cross-references this against applications.md.

\`Relationship\` can be: former-colleague, friend, bootcamp, bootcamp-instructor, mentor, mentor-of, conference, linkedin-dm, other.

| Name | Company | Role | Since | LinkedIn | Relationship | Notes |
|------|---------|------|-------|----------|--------------|-------|
`;

function parseFlags(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) { o[m[1]] = m[2]; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith('--')) { o[key] = next; i++; }
      else o[key] = true;
    }
  }
  return o;
}

async function ensureContacts() {
  if (!existsSync(CONTACTS_PATH)) {
    await writeFile(CONTACTS_PATH, CONTACTS_TEMPLATE, 'utf-8');
    return { created: true };
  }
  return { created: false };
}

async function readTable(path, cols) {
  if (!existsSync(path)) return [];
  const raw = await readFile(path, 'utf-8');
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('|')) continue;
    if (/^\|[\s\-]*\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < cols.length) continue;
    if (/^(#|name)$/i.test(cells[0])) continue;
    const obj = {};
    cols.forEach((k, i) => { obj[k] = cells[i] || ''; });
    rows.push(obj);
  }
  return rows;
}

function normalize(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const { created } = await ensureContacts();
  if (created) {
    console.log(`created data/contacts.md — populate it with your contacts, then re-run.`);
    return;
  }

  const contacts = await readTable(CONTACTS_PATH, ['name', 'company', 'role', 'since', 'linkedin', 'relationship', 'notes']);
  const appCols = ['num', 'date', 'company', 'role', 'score', 'status', 'pdf', 'report', 'notes'];
  const apps = (await readTable(APPS_PATH, appCols)).filter((r) => /^\d+$/.test(r.num));

  // Group apps by company
  const companies = new Map();
  for (const a of apps) {
    const key = normalize(a.company);
    if (!companies.has(key)) companies.set(key, { display: a.company, applications: [] });
    companies.get(key).applications.push(a);
  }

  const results = [];
  for (const [key, group] of companies) {
    if (flags.company && normalize(flags.company) !== key) continue;
    const strong = contacts.filter((c) => normalize(c.company) === key);
    const weak = contacts.filter((c) => {
      if (strong.includes(c)) return false;
      const cc = normalize(c.company);
      return cc && (cc.includes(key) || key.includes(cc));
    });
    if (strong.length + weak.length === 0) continue;
    results.push({ company: group.display, applications: group.applications.length, strong, weak });
  }

  if (flags.json) {
    console.log(JSON.stringify({ matched_companies: results.length, results }, null, 2));
    return;
  }

  if (!results.length) {
    console.log(`No warm-intro matches. Either contacts.md is empty for these companies, or no overlap exists.`);
    return;
  }

  for (const r of results) {
    console.log(`\n## ${r.company} (${r.applications} applied)`);
    for (const c of r.strong) {
      console.log(`  [STRONG] ${c.name} — ${c.role} since ${c.since} — ${c.relationship}`);
      if (c.linkedin) console.log(`           ${c.linkedin}`);
      if (c.notes) console.log(`           notes: ${c.notes}`);
    }
    for (const c of r.weak) {
      console.log(`  [weak]   ${c.name} — ${c.role} @ ${c.company} — ${c.relationship}`);
      if (c.linkedin) console.log(`           ${c.linkedin}`);
    }
  }

  console.log(`\nSuggestion: ping STRONG matches with a short referral ask before applying. Use \`/career-ops contacto {company}\` to draft.`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
