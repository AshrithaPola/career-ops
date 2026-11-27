# Resume Tailoring Rules (generic; applies to every tailored resume)

Binding rules for `modes/tailor-pipeline.md`, its worker and its reviewers. Personal facts (name, header,
employer-specific "never claim" lists) live in `cv.md`, `config/profile.yml` and `modes/_custom.md`, never here.
Page and summary limits live in `config/resume-gates.json` (currently 1 page, 2-3 line summary).

## Core principle
The resume is a **true** document tailored for ONE job. Honesty ceiling first, coverage and craft equal after.
Reorder, reword, compose and sharpen real facts. Never invent a fact, tool, metric, scope or title.

## Precedence ladder (higher wins on conflict)
1. Honesty: every claim traces to `cv.md` (or a confirmed answer saved into it). No source, no bullet.
2. `modes/_custom.md` house rules (header, page limit, employer-specific limits).
3. Requirement coverage: every HARD JD requirement is surfaced in an Experience/Project bullet, or is an honest GAP.
4. Craft: XYZ, specificity, JD-verbatim wording, no templated filler.
5. Layout and length.

## Two gates (check before every application)
- **Gate 1, the ATS/keyword gate:** JD terms the candidate genuinely has appear verbatim (or standard synonym) in bullets, not only in Skills.
- **Gate 2, the human gate:** a hiring manager skimming 10 seconds sees the most JD-relevant proof first, in each role's first bullet.

## Step 0: Requirement matrix (mandatory artifact)
Before any bullet is chosen, write `output/<dir>/requirements-matrix.md` from `templates/requirements-matrix.template.md`.
One row per JD responsibility AND qualification (soft ones too): `Requirement | Tier HARD/NICE | Bucket DIRECT/INFERABLE/GAP/BOILERPLATE | Source (cv.md atom) | Drafted`.
`check-resume.mjs` step 0 fails when the matrix is missing, a HARD row lacks a source, or a drafted claim has none. **No matrix, no render. No source, no bullet.**

### Gap-resolution ladder (for a HARD requirement with no atom)
1. Search `cv.md` again, including projects, open source and prior employers.
2. If it is INFERABLE from adjacent real work, reword that real work in the JD's terms (no new facts).
3. Otherwise ASK the candidate (same-level / partial / none). Save confirmed answers into `cv.md`.
4. Still nothing: mark `GAP`, leave it off the resume, and list it in the gap report. Never bluff.

## Selecting content
- Run `unused-strengths.mjs` (needs `data/cv-capability-index.json`, built by `node build-capability-index.mjs`, then reviewed). A real, JD-relevant strength that is not surfaced is a miss, unless justified with `<!-- coverage-ok: token reason -->`.
- Include only roles and projects that earn their space under the page limit. Keep the most JD-relevant first.
- The first bullet of each role is the most JD-weighted one.

## Bullet craft
- **XYZ:** accomplished X, measured by Y, by doing Z. Lead outcome bullets with the metric when a real one exists.
- **Completeness slots** (empty slot = add information, not words):
  - Built/shipped: what built, 3-4 concrete capabilities, how (named tools), impact (scale or time).
  - Process/breadth: what, scope (a count bound to its noun), method, outcome.
  - Incident/debug: what broke, where, root cause, fix, result.
- **JD-verbatim:** where the candidate truly did it, use the JD's own noun phrases and verbs, strengthened, not pasted ("responsible for" and "helped with" are weak).
- **Strong connectives:** "allowing", "enabling", "reducing", not "letting", "utilized".
- **Count binding:** every `N+` or number binds to the SAME noun as its source atom. No re-binding.
- **Swap test:** replace the company name. If the bullet still reads fine on any resume, it is generic; rewrite with real specifics.
- **No padding:** length follows from filled slots (about 1.5 to 2 lines). Do not add a filler tail, do not strip information to fit.
- **Variety:** vary bullet openings and connectives so the page does not read templated.
- No em/en dashes, no literal `**` in rendered output, no backticks.

## Summary
2 to 3 rendered lines (see config). Lead with the real role identity and the 2-3 JD-critical strengths, in the JD's words. Any years claim must equal what the dates support. No generic adjectives.

## Skills section
Group by category, JD-relevant terms first, only skills the candidate can discuss in an interview. Familiarity-only items are not claimed as experience.

## Honest handling of stretches
If the JD asks for more seniority or years than the candidate has, do not inflate. Surface the strongest real proof, and mention the gap in the report.

## Quality gate (all must pass; see `modes/_definition_of_done.md`)
`node check-resume.mjs output/<dir>/tailored-<dir>.md jds/<slug>.md --strict`: matrix, lint, JD coverage, metric traceability, templating (advisory), unused strengths, page estimate (advisory), then the independent 4-lens review.
