#!/usr/bin/env node
/**
 * extract-jd.mjs — Render a JS/SPA job page (Ashby, Workday, EA, etc.) with the
 * Playwright npm package and dump the visible text. Fallback for postings whose
 * content WebFetch can't see (client-rendered) and that aren't in an ATS public API.
 *
 * Usage: node tools/extract-jd.mjs <url> [maxChars]
 */
import { chromium } from 'playwright';

const url = process.argv[2];
const maxChars = parseInt(process.argv[3] || '8000', 10);
if (!url) { console.error('Usage: node tools/extract-jd.mjs <url> [maxChars]'); process.exit(2); }

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'networkidle', timeout: 35000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const text = await page.evaluate(() => document.body?.innerText || '');
  console.log(text.replace(/\n{3,}/g, '\n\n').trim().slice(0, maxChars));
} finally {
  await browser.close();
}
