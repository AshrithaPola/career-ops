// Shared gate limits (config/resume-gates.json), with safe defaults.
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
const here = dirname(fileURLToPath(import.meta.url));
// Style-rule defaults are the strict ones; config/resume-gates.json may relax them to warnings.
const defaults = { max_pages: 1, summary_min_lines: 2, summary_max_lines: 3, summary_max_bolds: 4, location_in_header_ok: true, first_five_words_metric: true, min_bolds_per_bullet: 1, approved_verb_list_hard: true, measurable_required: true, verb_repeat_hard: true };
let cfg = {};
try { cfg = JSON.parse(readFileSync(join(here, 'config', 'resume-gates.json'), 'utf8')); } catch {}
export const GATES = { ...defaults, ...cfg };
