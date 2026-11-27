# Workflow extensions (fork additions)

<!-- Fork-owned file: listed in config/local-paths.txt so update-system leaves it alone. -->

Tools ported from a friend's career-ops workflow onto upstream. They are **opt-in**:
nothing here changes `oferta` (the A-H evaluation). Block B, the Gaps section and Block E
in `modes/oferta.md` stay the only requirement-to-evidence mapping in a report.

Every tool reads and writes under the data root (`getCareerOpsRoot()`, so
`CAREER_OPS_ROOT` works) and reads the profile through `getProfilePath()`.

## Resume tailoring: requirements gate and 4-lens review

| What | How |
|---|---|
| Orchestrated tailoring (worker, gates, 4 independent review lenses) | `modes/tailor-pipeline.md` (uses `modes/tailor-worker.md`, `modes/verifier-fixer.md`) |
| Requirements matrix (one row per JD bullet) | `templates/requirements-matrix.template.md` saved as `output/<dir>/requirements-matrix.md` |
| Matrix gate: every JD bullet triaged, every HARD row sourced or asked | `node audit-requirements.mjs <matrix.md> <raw-jd.md>` |
| All gates in one run (matrix, lint, JD coverage, metric traceability, templating, unused strengths, page estimate) | `node check-resume.mjs <tailored.md> <raw-jd.md> [--strict]` |
| Rendered PDF page limit | `node verify-pdf.mjs <file.pdf> [--max N]` |
| Definition of done (Stop hook) | `node finalize-batch.mjs`, run by `.claude/hooks/resume-strict-gate.sh` |
| House rules | `config/resume-gates.json`: `max_pages` 1, summary 2-3 lines; `modes/_tailoring_rules.md`, `modes/_definition_of_done.md` |

## Analytics

| Question | Command |
|---|---|
| Which JD keywords does my CV keep missing? | `node keyword-gap.mjs [--last 40]` |
| Which companies or portals ghost me? | `node ghost-rate.mjs [--days 14]` |
| Apps per week, callback rate, burnout flag | `node velocity-check.mjs [--weeks 4]` |
| Where do rejections cluster? | `node cluster-rejections.mjs` |
| Do my scores predict callbacks? | `node calibrate-weights.mjs` |
| Strong CV items a tailored resume left out | `node unused-strengths.mjs <tailored.md> [--strict]` |

## Outreach

| What | Command |
|---|---|
| Contacts at companies I applied to (`data/contacts.md`) | `node warm-intro.mjs [--company X]` |
| Follow-up schedule in working days (`data/outreach.md`) | `node outreach-cadence.mjs --summary` |
| Find a work email (Apollo / Hunter / RocketReach, key-gated, capped) | `node contact-enrich.mjs --name ... --company ... --dry-run` |
| Outreach mode (draft only, never sends) | `modes/outreach.md` |

## Compensation

| What | Command |
|---|---|
| 4-year TC model with vesting, dilution, P10/P50/P90 | `node equity-modeler.mjs --base ... --equity ... --stage ...` |
| Comp seen in my own reports for a company or role | `node salary-enrich.mjs --company ... --role ...` |

## Hooks (`.claude/settings.json`, Stop event)

- `resume-strict-gate.sh`: blocks the turn end while a freshly built tailored resume fails the definition of done.
- `session-end.sh`: reminds you to run `node merge-tracker.mjs` when `batch/tracker-additions/` holds TSVs. It never merges by itself.

## Deliberately not ported or not wired

- **Years rule** (tailoring the summary's "N+ years" to the JD): rejected.
- `eligibility-check.mjs` contains a "max years required" filter with a default of 5. It stays a standalone tool and is not wired into any mode.
- `generate-match-matrix.mjs` stays standalone: `modes/oferta.md` forbids a second requirements matrix next to Block B.
- Security-job-board scanners, Word/docx rendering, and Windows/WSL export scripts: niche or platform-specific; upstream providers and the LaTeX/HTML PDF paths cover them.
