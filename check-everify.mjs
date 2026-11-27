#!/usr/bin/env node
/**
 * check-everify.mjs — E-Verify enrollment checker
 *
 * Queries the official USCIS E-Verify Tableau dashboard via Playwright.
 * Expands the date range to 10 years so historical enrollments appear.
 * Reports Account Status (Open = active, Terminated = not active).
 *
 * Usage:
 *   node check-everify.mjs "BRINC"
 *   node check-everify.mjs "BRINC Drones" --state WA
 *   node check-everify.mjs "Amazon" --json
 *
 * Exit codes:  0 = enrolled & active  |  1 = not found / terminated  |  2 = inconclusive
 */

import { chromium } from './lib/hardened-chromium.mjs';

const args = process.argv.slice(2);
const companyName = args.find(a => !a.startsWith('--'));
const jsonMode = args.includes('--json');

if (!companyName) {
  console.error('Usage: node check-everify.mjs "Company Name" [--json]');
  process.exit(2);
}

const TABLEAU_URL =
  'https://bigdataanalyticspub-sb.uscis.dhs.gov/views/E-VerifyEmployerSearch_17259895596010/Dashboard?:embed=y&:apiID=embhost0';

function out(result) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    const icon = result.enrolled === true ? '✅' : result.enrolled === false ? '❌' : '⚠️';
    console.log(`\n${icon}  E-Verify: ${result.status}`);
    if (result.matches?.length) {
      console.log(`\nMatches (${result.matches.length}):`);
      result.matches.forEach(m => console.log(`  • ${m}`));
    }
    if (result.accountStatus) console.log(`\nAccount Status: ${result.accountStatus}`);
    if (result.note) console.log(`Note: ${result.note}`);
    if (result.source) console.log(`Source: ${result.source}`);
    console.log('');
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();

  try {
    await page.goto(TABLEAU_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });

    // Wait for the Tableau filter textarea to render
    await page.waitForFunction(
      () => document.querySelectorAll('textarea.QueryBox').length > 0,
      { timeout: 30000 }
    ).catch(() => null);
    await page.waitForTimeout(2000);

    const queryBoxes = await page.$$('textarea.QueryBox');
    if (!queryBoxes.length) {
      out({ enrolled: null, status: 'Inconclusive — Tableau did not render', source: TABLEAU_URL, checkedAt: new Date().toISOString() });
      await browser.close();
      process.exit(2);
    }

    // ── Step 1: Expand date range via JS (force-click the dropdown) ───────────
    // Use evaluate to programmatically trigger Tableau's date picker
    const dateExpanded = await page.evaluate(() => {
      // Try to click the "This year" dropdown button via JS
      const btn = document.querySelector('button#dijit_form_DropDownButton_0');
      if (btn) {
        btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
      }
      return false;
    });

    if (dateExpanded) {
      await page.waitForTimeout(1500);
      // Look for "Last 10 Years" or any multi-year option in dropdown items
      const picked = await page.evaluate(() => {
        const items = Array.from(document.querySelectorAll(
          '.dijitMenuItemLabel, .dijitMenuItem, [class*="menuItem"], [role="menuitem"], [role="option"]'
        ));
        // Prefer "Last 10 Years" → "Last 5 Years" → last item in list
        const tenYear = items.find(el => /10\s*year/i.test(el.textContent));
        const fiveYear = items.find(el => /5\s*year/i.test(el.textContent));
        const lastItem = items[items.length - 1];
        const target = tenYear || fiveYear || lastItem;
        if (target) {
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          return target.textContent?.trim();
        }
        return null;
      });
      if (picked) await page.waitForTimeout(2000);
    }

    // ── Step 2: Clear Account Status filter to show both Open & Terminated ────
    // (Default shows both, but ensure nothing is accidentally filtered)

    // ── Step 3: Type company name into the Business Name QueryBox via JS ────────
    // Use evaluate to avoid viewport visibility issues with the Tableau iframe layout
    const typed = await page.evaluate((name) => {
      const boxes = Array.from(document.querySelectorAll('textarea.QueryBox'));
      const box = boxes[0];
      if (!box) return false;
      // Set value and dispatch events Tableau listens to
      box.value = name;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      // Dispatch Enter keydown — Tableau commits the filter on Enter
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      return true;
    }, companyName);

    if (!typed) {
      out({ enrolled: null, status: 'Inconclusive — could not interact with search box', source: TABLEAU_URL, checkedAt: new Date().toISOString() });
      await browser.close();
      process.exit(2);
    }
    await page.waitForTimeout(400);

    // Wait for Tableau to filter and re-render results
    await page.waitForTimeout(6000);

    // ── Step 4: Extract results ───────────────────────────────────────────────
    const results = await page.evaluate((query) => {
      const text = document.body.innerText;

      // Total record count
      const totalMatch = text.match(/Total Records Filtered:\s*\n?\s*([\d,]+)/i);
      const totalRecords = totalMatch ? parseInt(totalMatch[1].replace(/,/g, ''), 10) : null;

      const noResults =
        totalRecords === 0 ||
        /no\s+result/i.test(text) ||
        /0\s+match/i.test(text);

      // Extract rows that contain the query — also capture surrounding lines for context
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      const matches = [];
      const openMatches = [];
      const terminatedMatches = [];

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(query.toLowerCase())) {
          // Skip if this line is part of the filter UI
          const ctx = lines.slice(Math.max(0, i - 1), i + 8).join(' | ');
          if (/filter|input employer|legal name|DBA/i.test(ctx.slice(0, 80))) continue;

          const row = lines.slice(i, i + 8).join(' | ').slice(0, 300);
          matches.push(row);

          // Determine account status from surrounding lines
          const rowWindow = lines.slice(i, i + 10).join(' ').toLowerCase();
          if (/\bopen\b/.test(rowWindow)) openMatches.push(row);
          else if (/terminated/.test(rowWindow)) terminatedMatches.push(row);
        }
      }

      // Determine overall account status
      let accountStatus = null;
      if (openMatches.length > 0 && terminatedMatches.length === 0) accountStatus = 'Open (Active)';
      else if (terminatedMatches.length > 0 && openMatches.length === 0) accountStatus = 'Terminated';
      else if (openMatches.length > 0 && terminatedMatches.length > 0) accountStatus = 'Mixed — some Open, some Terminated';
      else if (matches.length > 0) accountStatus = 'Found — status unclear (check manually)';

      return { totalRecords, noResults, matches, accountStatus, openMatches, terminatedMatches, snippet: text.slice(0, 4000) };
    }, companyName);

    const hasMatches = results.matches.length > 0 || (results.totalRecords !== null && results.totalRecords > 0);
    const isActive = results.openMatches?.length > 0;
    const isTerminated = results.openMatches?.length === 0 && results.terminatedMatches?.length > 0;

    if (hasMatches) {
      const statusLabel = isTerminated
        ? 'TERMINATED (was enrolled, account closed)'
        : isActive
          ? 'ENROLLED & ACTIVE'
          : 'ENROLLED (status unclear)';

      out({
        enrolled: !isTerminated,
        status: `${statusLabel} — "${companyName}" found in E-Verify`,
        matches: results.matches,
        accountStatus: results.accountStatus,
        note: isTerminated
          ? 'STEM OPT BLOCKER: Account terminated — employer no longer E-Verify enrolled.'
          : isActive
            ? 'STEM OPT eligible: E-Verify account is Open/Active.'
            : 'Verify Account Status manually at e-verify.gov.',
        source: 'e-verify.gov (Tableau live data)',
        checkedAt: new Date().toISOString()
      });
      await browser.close();
      process.exit(isTerminated ? 1 : 0);
    }

    if (results.noResults) {
      out({
        enrolled: false,
        status: `NOT ENROLLED — "${companyName}" not found in E-Verify database`,
        matches: [],
        accountStatus: null,
        note: 'STEM OPT BLOCKER: Employer not found. Ask recruiter to confirm before proceeding.',
        source: 'e-verify.gov (Tableau live data)',
        checkedAt: new Date().toISOString()
      });
      await browser.close();
      process.exit(1);
    }

    out({
      enrolled: null,
      status: 'Inconclusive — verify manually at e-verify.gov',
      matches: [],
      accountStatus: null,
      note: `Could not parse results. totalRecords=${results.totalRecords}. Snippet:\n${results.snippet.slice(0, 500)}`,
      source: 'e-verify.gov (Tableau)',
      checkedAt: new Date().toISOString()
    });
    await browser.close();
    process.exit(2);

  } catch (err) {
    out({
      enrolled: null,
      status: 'Error — check manually at e-verify.gov',
      matches: [],
      note: err.message?.slice(0, 400),
      source: 'e-verify.gov',
      checkedAt: new Date().toISOString()
    });
    await browser.close();
    process.exit(2);
  }
})();
