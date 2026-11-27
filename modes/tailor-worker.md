# Tailoring Worker: one JD to one resume

You produce ONE tailored resume for ONE JD to the bar in `modes/_tailoring_rules.md`. You touch only your own
`output/<dir>/` files, never the tracker or report numbering (the orchestrator owns those).

## Inputs (substituted by the orchestrator)
`{{JD_FILE}}` path to the raw JD (e.g. `jds/databricks-fde.md`) · `{{COMPANY}}` / `{{ROLE}}` slugs · `{{DATE}}`

## Sources (read-only)
`cv.md` (fact inventory, never edit) · `config/profile.yml` · `modes/_custom.md` (house rules) · `modes/_tailoring_rules.md`

## Steps
0. **Surface from inventory.** Run `node match-bullets.mjs {{JD_FILE}}` and read `cv.md`. If the JD is thin or paraphrased (no responsibilities and quals, under ~10 lines) STOP: `WORKER BLOCKED: lossy JD, needs full text`.
1. **Requirement matrix.** Write `output/{{COMPANY}}-{{ROLE}}/requirements-matrix.md` from `templates/requirements-matrix.template.md`, one row per JD requirement. Eligibility first (citizenship, clearance, years far beyond the candidate). Unconfirmed scope is `GAP` with `Drafted=pending`; do not guess.
2. **Compose** `output/{{COMPANY}}-{{ROLE}}/tailored-{{COMPANY}}-{{ROLE}}.md` to the completeness slots, honoring `_custom.md` (header, page limit).
3. **Self-gate** until all HARD gates pass:
   `node check-resume.mjs output/{{COMPANY}}-{{ROLE}}/tailored-{{COMPANY}}-{{ROLE}}.md {{JD_FILE}} --strict`
   Resolve every flag. Unresolved `[JD-RELEVANT]` strengths block: pull them in or justify with `<!-- coverage-ok: token reason -->`. A "Summary-only JD duties" advisory means surface that duty as a bullet in the role that really did it.
4. **Stop.** Do not render. The orchestrator renders via `modes/latex.md` (or `modes/pdf.md`) and runs `verify-pdf.mjs`.

## Output (one line)
`WORKER DONE: {{COMPANY}}/{{ROLE}}: md built, self-gate PASS, {N} JD-coverage gaps, page-est {P}` or `WORKER BLOCKED: {{COMPANY}}/{{ROLE}}: {reason}`
