#!/usr/bin/env node

/**
 * outreach-cadence.mjs — Person-centric outreach follow-up cadence, in WORKING days.
 *
 * Companion to followup-cadence.mjs (which is application-centric, calendar days).
 * This one tracks the cold/warm OUTREACH pipeline in data/outreach.md and tells you
 * which people are due for a follow-up, counted in business days (skips weekends).
 *
 * Cadence (override via config/profile.yml → outreach:):
 *   - follow_up_working_days: 5   (default; user asked for 5-7)
 *   - max_follow_ups: 2           (then STOP — never a 3rd)
 *   - Stop immediately on Status = replied | bounced | stop.
 *
 * SAFE: read-only. Never sends, never edits outreach.md. Drafts/sends are the
 * mode's job and always pass through your review (draft-only).
 *
 * Usage:
 *   node outreach-cadence.mjs                 # JSON
 *   node outreach-cadence.mjs --summary       # table
 *   node outreach-cadence.mjs --due-only
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCareerOpsRoot } from './path-resolver.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUTREACH_FILE = join(getCareerOpsRoot(), 'data/outreach.md');
const PROFILE_FILE = join(getCareerOpsRoot(), 'config/profile.yml');

const args = process.argv.slice(2);
const summaryMode = args.includes('--summary');
const dueOnly = args.includes('--due-only');

function loadCadence() {
  const cfg = { follow_up_working_days: 5, max_follow_ups: 2 };
  if (existsSync(PROFILE_FILE)) {
    const raw = readFileSync(PROFILE_FILE, 'utf-8');
    const w = raw.match(/follow_up_working_days:\s*(\d+)/);
    const m = raw.match(/max_follow_ups:\s*(\d+)/);
    if (w) cfg.follow_up_working_days = Number(w[1]);
    if (m) cfg.max_follow_ups = Number(m[1]);
  }
  return cfg;
}

function today() { return new Date(new Date().toISOString().split('T')[0]); }
function parseDate(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s).trim())) return null;
  return new Date(s.trim());
}
// Business days between two dates (Mon-Fri), exclusive of start, inclusive of end steps.
function workingDaysBetween(from, to) {
  if (!from || !to || to <= from) return 0;
  let count = 0;
  const d = new Date(from);
  while (d < to) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}
function addWorkingDays(date, n) {
  const d = new Date(date);
  let added = 0;
  while (added < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) added++;
  }
  return d.toISOString().split('T')[0];
}

// Schema: | # | App# | Company | Role | Person | Title | Type | LinkedIn | Email | Confidence | Source | Status | First-Contact | Followups | Next | Notes |
const COLS = ['num', 'appNum', 'company', 'role', 'person', 'title', 'type', 'linkedin', 'email', 'confidence', 'source', 'status', 'firstContact', 'followups', 'next', 'notes'];

function parseOutreach() {
  if (!existsSync(OUTREACH_FILE)) return [];
  const content = readFileSync(OUTREACH_FILE, 'utf-8');
  const rows = [];
  for (const line of content.split('\n')) {
    if (!line.startsWith('|')) continue;
    if (/^\|[\s\-:|]+\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (!/^\d+$/.test(cells[0] || '')) continue;
    const obj = {};
    COLS.forEach((k, i) => { obj[k] = cells[i] || ''; });
    rows.push(obj);
  }
  return rows;
}

const ACTIONABLE = new Set(['sent', 'contacted']);
const STOP = new Set(['replied', 'bounced', 'stop', 'declined']);

function analyze() {
  const cadence = loadCadence();
  const rows = parseOutreach();
  const now = today();
  const entries = [];

  for (const r of rows) {
    const status = r.status.toLowerCase();
    if (STOP.has(status)) continue;
    if (!ACTIONABLE.has(status)) continue; // identified/enriched/drafted = not yet sent

    const followups = Number(r.followups) || 0;
    const last = parseDate(r.next && /^\d{4}-\d{2}-\d{2}$/.test(r.next) ? null : r.firstContact) || parseDate(r.firstContact);
    // "last contact" = most recent of firstContact (follow-ups advance it via the mode).
    const anchor = parseDate(r.firstContact);
    if (!anchor) continue;

    if (followups >= cadence.max_follow_ups) {
      entries.push({ ...pick(r), status, followups, urgency: 'done', next: null, workingDaysSince: workingDaysBetween(anchor, now) });
      continue;
    }
    const nextDate = r.next && parseDate(r.next) ? r.next : addWorkingDays(anchor, cadence.follow_up_working_days);
    const wdSince = workingDaysBetween(anchor, now);
    const due = parseDate(nextDate) && now >= parseDate(nextDate);
    entries.push({ ...pick(r), status, followups, next: nextDate, workingDaysSince: wdSince, urgency: due ? 'due' : 'waiting' });
  }

  const order = { due: 0, waiting: 1, done: 2 };
  entries.sort((a, b) => (order[a.urgency] ?? 9) - (order[b.urgency] ?? 9));
  const filtered = dueOnly ? entries.filter(e => e.urgency === 'due') : entries;

  return {
    metadata: {
      analysisDate: now.toISOString().split('T')[0],
      tracked: rows.length,
      actionable: entries.length,
      due: entries.filter(e => e.urgency === 'due').length,
      waiting: entries.filter(e => e.urgency === 'waiting').length,
      done: entries.filter(e => e.urgency === 'done').length,
    },
    cadence,
    entries: filtered,
  };
}

function pick(r) {
  return { num: r.num, appNum: r.appNum, company: r.company, role: r.role, person: r.person, type: r.type, email: r.email, firstContact: r.firstContact };
}

function printSummary(res) {
  const { metadata: m, entries } = res;
  console.log(`\nOutreach Cadence — ${m.analysisDate} (${res.cadence.follow_up_working_days} working days, max ${res.cadence.max_follow_ups})`);
  console.log(`${m.actionable} actionable | ${m.due} due | ${m.waiting} waiting | ${m.done} maxed\n`);
  if (!entries.length) { console.log('  Nothing to follow up on. Send some outreach first (modes/outreach.md).\n'); return; }
  console.log('  ' + 'Company'.padEnd(16) + 'Person'.padEnd(20) + 'Type'.padEnd(11) + 'F/U'.padEnd(5) + 'Next'.padEnd(13) + 'State');
  console.log('  ' + '-'.repeat(74));
  for (const e of entries) {
    console.log('  ' +
      String(e.company).substring(0, 15).padEnd(16) +
      String(e.person).substring(0, 19).padEnd(20) +
      String(e.type).padEnd(11) +
      String(e.followups).padEnd(5) +
      String(e.next || '-').padEnd(13) +
      e.urgency.toUpperCase());
  }
  console.log('');
}

const res = analyze();
if (summaryMode) printSummary(res);
else console.log(JSON.stringify(res, null, 2));
