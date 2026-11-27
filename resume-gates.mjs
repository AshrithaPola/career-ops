// Shared gate limits (config/resume-gates.json), with safe defaults.
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
const here = dirname(fileURLToPath(import.meta.url));
const defaults = { max_pages: 1, summary_min_lines: 2, summary_max_lines: 3, summary_max_bolds: 4, location_in_header_ok: true };
let cfg = {};
try { cfg = JSON.parse(readFileSync(join(here, 'config', 'resume-gates.json'), 'utf8')); } catch {}
export const GATES = { ...defaults, ...cfg };
