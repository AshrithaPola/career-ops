#!/usr/bin/env node
/**
 * build-capability-index.mjs — draft data/cv-capability-index.json from cv.md.
 * Every capability is backed by a real cv.md bullet (a vocab term found in a bullet under a role/project heading).
 * Review the output; delete anything that is familiarity-only. Usage: node build-capability-index.mjs [--force]
 */
import fs from 'fs';
import path from 'path';
import { FDE_VOCAB } from './vocab.mjs';
import { getCareerOpsRoot } from './path-resolver.mjs';
const ROOT = getCareerOpsRoot();
const OUT = path.join(ROOT, 'data', 'cv-capability-index.json');
const CV_PATH = path.join(ROOT, 'cv.md');
if (fs.existsSync(OUT) && !process.argv.includes('--force')) { console.error('Index exists. Use --force to rebuild.'); process.exit(1); }
if (!fs.existsSync(CV_PATH)) { console.error(`cv.md not found at ${CV_PATH}. Add your CV there (see modes/_onboarding.md), then re-run.`); process.exit(1); }
const cv = fs.readFileSync(CV_PATH, 'utf8');
const wholeWord = (h, k) => new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i').test(h);
const found = new Map(); let cur = null;
for (const ln of cv.split('\n')) {
  const h = ln.match(/^#{3,4}\s+(.*)/); if (h) { cur = h[1].split('|')[0].trim(); continue; }
  const b = ln.match(/^\s*-\s+(.*)/); if (!b || !cur || /^<!--/.test(ln.trim())) continue;
  const low = b[1].toLowerCase();
  for (const t of new Set(FDE_VOCAB)) if (wholeWord(low, t)) { if (!found.has(t)) found.set(t, new Set()); found.get(t).add(cur); }
}
const capabilities = [...found].map(([t, ev]) => ({ id: t.replace(/[^a-z0-9]+/g, '-'), label: t, evidence: [...ev].join(' / '), patterns: [t] }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ _README: 'Draft capability inventory built from real cv.md bullets by build-capability-index.mjs. Remove familiarity-only items. Never add a capability without a real bullet behind it.', capabilities }, null, 2));
console.log(`Wrote ${capabilities.length} capabilities to data/cv-capability-index.json. Review before relying on --strict.`);
