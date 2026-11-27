#!/usr/bin/env node

/**
 * contact-enrich.mjs — Find a work email for a named person at a company.
 *
 * Pluggable providers, tried in order until one returns a hit:
 *   1. apollo      — Apollo.io people/match       (env APOLLO_API_KEY)     FREE tier: 50/mo (capped here)
 *   2. hunter      — Hunter.io email-finder       (env HUNTER_API_KEY)     fallback
 *   3. rocketreach — RocketReach lookupProfile     (env ROCKETREACH_API_KEY) fallback
 *
 * ZERO-RISK / SAFE BY DEFAULT:
 *   - Read-only lookup. Writes nothing except a monthly usage counter.
 *   - No key set for a provider → that provider is skipped (no crash, no cost).
 *   - No keys at all → prints "no providers configured" and exits 0.
 *   - Apollo monthly cap (default 50, profile.yml: outreach.apollo_monthly_cap)
 *     is enforced HERE — once hit, apollo is skipped and the next provider runs.
 *     The cap is a gate, not a rule to remember.
 *   - --dry-run performs no network calls; shows which providers WOULD run.
 *
 * This script does NOT persist contacts. modes/outreach.md decides what to write
 * to data/outreach.md, and only after you review it.
 *
 * Usage:
 *   node contact-enrich.mjs --name "Jane Doe" --company "Vanta" --domain vanta.com --title "Security Manager"
 *   node contact-enrich.mjs --name "Jane Doe" --company "Vanta" --json
 *   node contact-enrich.mjs --name "Jane Doe" --company "Vanta" --dry-run
 *   node contact-enrich.mjs --usage           # show this month's provider usage
 */

import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const USAGE_PATH = resolve(getCareerOpsRoot(), 'data/enrich-usage.tsv');
const PROFILE_PATH = resolve(getCareerOpsRoot(), 'config/profile.yml');

const DEFAULT_APOLLO_CAP = 50; // free tier

function parseFlags(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--usage') { o.usage = true; continue; }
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

function currentMonth() {
  // YYYY-MM in UTC. Date.now is fine in a standalone CLI (not a workflow script).
  return new Date().toISOString().slice(0, 7);
}

async function loadApolloCap() {
  if (!existsSync(PROFILE_PATH)) return DEFAULT_APOLLO_CAP;
  try {
    const raw = await readFile(PROFILE_PATH, 'utf-8');
    const m = raw.match(/apollo_monthly_cap:\s*(\d+)/);
    return m ? Number(m[1]) : DEFAULT_APOLLO_CAP;
  } catch { return DEFAULT_APOLLO_CAP; }
}

// --- Monthly usage ledger (provider \t month \t count) ---
async function readUsage() {
  const usage = {};
  if (!existsSync(USAGE_PATH)) return usage;
  const raw = await readFile(USAGE_PATH, 'utf-8');
  for (const line of raw.split('\n')) {
    const [provider, month, count] = line.split('\t');
    if (!provider || !month) continue;
    usage[`${provider}\t${month}`] = Number(count) || 0;
  }
  return usage;
}
async function bumpUsage(provider) {
  const usage = await readUsage();
  const key = `${provider}\t${currentMonth()}`;
  usage[key] = (usage[key] || 0) + 1;
  const body = Object.entries(usage).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n';
  await mkdir(dirname(USAGE_PATH), { recursive: true });
  await writeFile(USAGE_PATH, body, 'utf-8');
  return usage[key];
}
function usedThisMonth(usage, provider) {
  return usage[`${provider}\t${currentMonth()}`] || 0;
}

function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return { first: parts[0] || '', last: parts.slice(1).join(' ') || '' };
}
function domainFromCompany(company) {
  // Best-effort only. A real domain via --domain is always better.
  return String(company || '').toLowerCase().replace(/[^a-z0-9]+/g, '') + '.com';
}

async function safeFetchJson(url, opts) {
  try {
    const res = await fetch(url, opts);
    const status = res.status;
    let body = null;
    try { body = await res.json(); } catch { /* non-json */ }
    return { ok: res.ok, status, body };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

// --- Providers. Each returns {email, confidence, raw} | null and never throws. ---
async function apolloLookup({ name, company, domain, title }) {
  const key = process.env.APOLLO_API_KEY;
  if (!key) return { skipped: 'no APOLLO_API_KEY' };
  const { first, last } = splitName(name);
  const r = await safeFetchJson('https://api.apollo.io/api/v1/people/match?reveal_personal_emails=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'X-Api-Key': key },
    body: JSON.stringify({ first_name: first, last_name: last, organization_name: company, domain, title }),
  });
  if (!r.ok) return { error: `apollo http ${r.status}${r.error ? ' ' + r.error : ''}` };
  const p = r.body && r.body.person;
  const email = p && (p.email || (Array.isArray(p.personal_emails) && p.personal_emails[0]));
  if (!email) return { error: 'apollo: no email returned (may be locked on free tier)' };
  return { email, confidence: p.email_status || 'unknown', raw: { title: p.title, linkedin: p.linkedin_url } };
}

async function hunterLookup({ name, company, domain }) {
  const key = process.env.HUNTER_API_KEY;
  if (!key) return { skipped: 'no HUNTER_API_KEY' };
  const { first, last } = splitName(name);
  const dom = domain || domainFromCompany(company);
  const url = `https://api.hunter.io/v2/email-finder?domain=${encodeURIComponent(dom)}&first_name=${encodeURIComponent(first)}&last_name=${encodeURIComponent(last)}&api_key=${encodeURIComponent(key)}`;
  const r = await safeFetchJson(url);
  if (!r.ok) return { error: `hunter http ${r.status}${r.error ? ' ' + r.error : ''}` };
  const d = r.body && r.body.data;
  if (!d || !d.email) return { error: 'hunter: no email found' };
  return { email: d.email, confidence: d.score != null ? `${d.score}%` : 'unknown', raw: { position: d.position } };
}

async function rocketreachLookup({ name, company, title }) {
  const key = process.env.ROCKETREACH_API_KEY;
  if (!key) return { skipped: 'no ROCKETREACH_API_KEY' };
  const url = `https://api.rocketreach.co/v2/api/lookupProfile?name=${encodeURIComponent(name)}&current_employer=${encodeURIComponent(company || '')}&current_title=${encodeURIComponent(title || '')}`;
  const r = await safeFetchJson(url, { headers: { 'Api-Key': key } });
  if (!r.ok) return { error: `rocketreach http ${r.status}${r.error ? ' ' + r.error : ''}` };
  const emails = r.body && (r.body.emails || (r.body.profile && r.body.profile.emails));
  const first = Array.isArray(emails) && emails.length ? (emails[0].email || emails[0]) : null;
  if (!first) return { error: 'rocketreach: no email found' };
  return { email: first, confidence: (emails[0] && emails[0].grade) || 'unknown', raw: {} };
}

// Hunter Domain Search — list people + emails at a company (sourcing without WebSearch).
async function hunterDomainSearch({ domain, department, seniority, limit }) {
  const key = process.env.HUNTER_API_KEY;
  if (!key) return { skipped: 'no HUNTER_API_KEY' };
  const params = new URLSearchParams({ domain, api_key: key, limit: String(limit || 10) });
  // Hunter accepts a fixed department enum; map common synonyms, drop anything unknown (avoids HTTP 400).
  const DEPTS = new Set(['executive', 'it', 'finance', 'management', 'sales', 'legal', 'support', 'hr', 'marketing', 'communication', 'education', 'design', 'health', 'operations']);
  const DEPT_SYN = { engineering: 'it', eng: 'it', security: 'it', infosec: 'it', tech: 'it', technology: 'it', product: 'it' };
  if (department) {
    const d = String(department).toLowerCase();
    const mapped = DEPTS.has(d) ? d : DEPT_SYN[d];
    if (mapped) params.set('department', mapped);
  }
  // Hunter seniority enum: junior | senior | executive.
  if (seniority && ['junior', 'senior', 'executive'].includes(String(seniority).toLowerCase())) {
    params.set('seniority', String(seniority).toLowerCase());
  }
  const r = await safeFetchJson(`https://api.hunter.io/v2/domain-search?${params.toString()}`);
  if (!r.ok) return { error: `hunter domain-search http ${r.status}${r.error ? ' ' + r.error : ''}` };
  const d = r.body && r.body.data;
  const emails = (d && d.emails) || [];
  return {
    pattern: d && d.pattern,
    people: emails.map((e) => ({
      name: [e.first_name, e.last_name].filter(Boolean).join(' ') || null,
      email: e.value,
      position: e.position || null,
      seniority: e.seniority || null,
      department: e.department || null,
      confidence: e.confidence != null ? `${e.confidence}%` : 'unknown',
      linkedin: e.linkedin || null,
    })),
  };
}

// Hunter Email Verifier — confirm a found address is deliverable BEFORE any send.
async function hunterVerify(email) {
  const key = process.env.HUNTER_API_KEY;
  if (!key) return { skipped: 'no HUNTER_API_KEY' };
  const params = new URLSearchParams({ email, api_key: key });
  const r = await safeFetchJson(`https://api.hunter.io/v2/email-verifier?${params.toString()}`);
  if (!r.ok) return { error: `hunter verifier http ${r.status}${r.error ? ' ' + r.error : ''}` };
  const d = r.body && r.body.data;
  if (!d) return { error: 'hunter verifier: no data' };
  return { status: d.status, score: d.score, result: d.result, disposable: d.disposable, webmail: d.webmail, accept_all: d.accept_all };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const usage = await readUsage();

  if (flags.usage) {
    const month = currentMonth();
    const cap = await loadApolloCap();
    const rows = Object.entries(usage)
      .filter(([k]) => k.endsWith(month))
      .map(([k, v]) => ({ provider: k.split('\t')[0], count: v }));
    if (flags.json) { console.log(JSON.stringify({ month, apollo_cap: cap, usage: rows }, null, 2)); return; }
    console.log(`Enrichment usage — ${month} (apollo cap ${cap}/mo)`);
    if (!rows.length) console.log('  none this month');
    for (const r of rows) console.log(`  ${r.provider}: ${r.count}`);
    return;
  }

  // Hunter Domain Search — source people at a company (needs --domain, not --name).
  if (flags['domain-search']) {
    if (!flags.domain) { console.error('domain-search needs --domain (e.g. --domain vanta.com)'); process.exit(2); }
    const res = await hunterDomainSearch({ domain: flags.domain, department: flags.department, seniority: flags.seniority, limit: flags.limit });
    if (res.skipped) { console.error(`domain-search skipped — ${res.skipped} (set HUNTER_API_KEY)`); process.exit(2); }
    if (res.error) { console.error(res.error); process.exit(2); }
    await bumpUsage('hunter-domain');
    if (flags.json) { console.log(JSON.stringify({ domain: flags.domain, pattern: res.pattern, count: res.people.length, people: res.people }, null, 2)); return; }
    console.log(`Domain search — ${flags.domain} (pattern: ${res.pattern || 'unknown'}), ${res.people.length} people`);
    for (const p of res.people) console.log(`  ${p.name || '(no name)'} — ${p.position || '?'} [${p.seniority || '-'}/${p.department || '-'}] ${p.email} (${p.confidence})`);
    console.log(`\n  VERIFY before use; do not auto-send.`);
    return;
  }

  // Standalone verify — confirm a known address is deliverable, no enrichment.
  if (flags.verify && flags.email && !flags.name) {
    const v = await hunterVerify(flags.email);
    if (!v.skipped) await bumpUsage('hunter-verify');
    if (flags.json) { console.log(JSON.stringify({ email: flags.email, verification: v }, null, 2)); return; }
    console.log(`Verify ${flags.email}: ${v.status || v.error || 'unknown'}${v.score != null ? ` (score ${v.score})` : ''}`);
    return;
  }

  if (!flags.name || !flags.company) {
    console.error('usage: node contact-enrich.mjs --name "First Last" --company "Company" [--domain d.com] [--title "..."] [--verify] [--json] [--dry-run]');
    console.error('   or: node contact-enrich.mjs --domain-search --domain company.com [--department engineering] [--seniority senior] [--limit 10]');
    console.error('   or: node contact-enrich.mjs --verify --email person@company.com');
    process.exit(2);
  }

  const apolloCap = await loadApolloCap();
  const ctx = { name: flags.name, company: flags.company, domain: flags.domain, title: flags.title };

  // Provider plan (respect apollo monthly cap; skip providers without keys).
  const plan = [];
  const apolloUsed = usedThisMonth(usage, 'apollo');
  const apolloCapped = apolloUsed >= apolloCap;
  plan.push({ name: 'apollo', keyed: !!process.env.APOLLO_API_KEY, note: apolloCapped ? `capped (${apolloUsed}/${apolloCap} used)` : `${apolloUsed}/${apolloCap} used`, run: !apolloCapped, fn: apolloLookup });
  plan.push({ name: 'hunter', keyed: !!process.env.HUNTER_API_KEY, note: 'fallback', run: true, fn: hunterLookup });
  plan.push({ name: 'rocketreach', keyed: !!process.env.ROCKETREACH_API_KEY, note: 'fallback', run: true, fn: rocketreachLookup });

  if (flags.dryRun) {
    const wouldRun = plan.filter(p => p.keyed && p.run).map(p => p.name);
    const out = { dryRun: true, name: ctx.name, company: ctx.company, wouldRun, plan: plan.map(p => ({ provider: p.name, hasKey: p.keyed, willRun: p.keyed && p.run, note: p.note })) };
    if (flags.json) console.log(JSON.stringify(out, null, 2));
    else {
      console.log(`DRY RUN — no network calls`);
      for (const p of plan) console.log(`  ${p.name}: ${p.keyed ? (p.run ? 'would run' : 'skip — ' + p.note) : 'skip — no key'}`);
      if (!wouldRun.length) console.log('  → no providers configured. Set APOLLO_API_KEY / HUNTER_API_KEY / ROCKETREACH_API_KEY.');
    }
    return;
  }

  const attempts = [];
  let chosen = null;
  for (const p of plan) {
    if (!p.keyed) { attempts.push({ provider: p.name, result: 'skipped — no key' }); continue; }
    if (!p.run) { attempts.push({ provider: p.name, result: `skipped — ${p.note}` }); continue; }
    const res = await p.fn(ctx);
    if (res && res.skipped) { attempts.push({ provider: p.name, result: `skipped — ${res.skipped}` }); continue; }
    // Count any real API call against monthly usage (Apollo cap depends on this).
    const used = await bumpUsage(p.name);
    if (res && res.email) {
      attempts.push({ provider: p.name, result: 'hit', email: res.email, confidence: res.confidence, usedThisMonth: used });
      chosen = { provider: p.name, email: res.email, confidence: res.confidence, raw: res.raw || {} };
      break;
    }
    attempts.push({ provider: p.name, result: res && res.error ? res.error : 'no hit', usedThisMonth: used });
  }

  if (flags.verify && chosen && chosen.email) {
    const v = await hunterVerify(chosen.email);
    if (!v.skipped) await bumpUsage('hunter-verify');
    chosen.verification = v;
  }

  const out = { name: ctx.name, company: ctx.company, domain: ctx.domain || null, chosen, attempts };
  if (flags.json) { console.log(JSON.stringify(out, null, 2)); return; }

  console.log(`Contact enrichment — ${ctx.name} @ ${ctx.company}`);
  for (const a of attempts) {
    if (a.result === 'hit') console.log(`  ${a.provider}: ${a.email} (confidence ${a.confidence})`);
    else console.log(`  ${a.provider}: ${a.result}`);
  }
  if (chosen) {
    const vf = chosen.verification
      ? ` [verify: ${chosen.verification.status || chosen.verification.error}${chosen.verification.score != null ? ' ' + chosen.verification.score : ''}]`
      : ' (add --verify to confirm)';
    console.log(`\n  → best: ${chosen.email} via ${chosen.provider}.${vf} Do not auto-send.`);
  }
  else console.log(`\n  → no email found. Try --domain, or add it manually to data/outreach.md.`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
