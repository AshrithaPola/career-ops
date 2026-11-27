# Definition of Done: a tailored resume is DONE only when all of this is true

Mechanical half is enforced by `finalize-batch.mjs` (Stop hook, `.claude/hooks/resume-strict-gate.sh`).
Judgment half is enforced by requiring `output/<dir>/review.md`.

## A. Mechanical floor (auto-enforced)
- [ ] `check-resume --strict`: all HARD gates green
- [ ] at least 2 bullets per block
- [ ] rendered PDF within `max_pages` from `config/resume-gates.json` (currently 1), verified by `verify-pdf.mjs`
- [ ] `output/<dir>/jd.path` written (pairs the JD)

## B. Judgment floor (`output/<dir>/review.md`)
`review.md` must NAME all 4 lenses (missing-experience, generic-templated, honesty-attribution, hiring-manager), reference the page count (e.g. "1pp") and END with `VERDICT: SHIP-CLEAN` or `VERDICT: FIXES-APPLIED`.
- [ ] Independent review ran: fresh-context agent(s), all 4 lenses. The worker's self-report is not this.
- [ ] Counted-noun sweep: every number binds to the same noun as in `cv.md`.
- [ ] Register scan: no casual JD echo, no weak verbs.
- [ ] Length = slots, not padding.
- [ ] Rendered PDF visually read: no empty headers, no literal `**`, no dashes, header matches `modes/_custom.md`.

## C. Batch level
- [ ] `eligibility-check.mjs` ran on every JD (do not reason it by hand).
- [ ] `node merge-tracker.mjs` then `node verify-pipeline.mjs` clean.

## Where rules live
Mechanically detectable: a gate or the hook. Compose-time: `modes/_tailoring_rules.md`. Personal scope: `modes/_custom.md`, `cv.md`, `config/profile.yml`.
