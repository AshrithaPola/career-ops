# Mode: tailor-pipeline — lean multi-pass tailoring (load fix + independent review)

Opt-in orchestration that wraps the EXISTING tools (worker, gates, reviewer, render) to fix the two root
causes of "off" resumes: **load** (one overloaded brain juggling many resumes) and **shared blind spots**
(the author reviewing its own work). It does NOT replace the single-pass path — that stays as the fallback.
Honesty ceiling; coverage and craft co-equal.

## Core shape — thin orchestrator → fresh worker per resume → fresh 4-lens reviewer → deterministic floor
The orchestrator (you, the main thread) holds ONLY status + file paths — never raw bullets — so your context
stays flat across the batch. Each resume is composed inside a FRESH subagent context (working-set reset per
resume), reviewed by a SEPARATE fresh subagent (independence), and gated by deterministic scripts (honesty floor).
**Do not slice a single resume across agents** (preserves whole-resume coherence) and **do not compose inline
in the orchestrator** (that re-introduces the load you are removing).

## Per-resume loop (run resumes SEQUENTIALLY)
```
1. INTAKE  (orchestrator)
   - Store the RAW JD verbatim in jds/<slug>.md. NEVER paraphrase/compress. If you only have a snippet,
     mark `<!-- PARTIAL: paste full JD -->` and ASK the user — do not backfill from a summary.
   - Completeness sniff: does it read like a real posting (responsibilities + quals)? If thin → ask.

2. GAP-ASK  (orchestrator — FRONT-LOADED, batched, ONCE)
   - Quick matrix pass: which HARD requirements have no cv.md atom? Batch those into one question set and
     ASK the user up front (depth: same-level / partial / none). Persist confirmed answers to cv.md (tier 1)
     or the re-verify register. Only now dispatch the worker. (This is the input residual multi-agent can't fix.)

3. COMPOSE  (subagent — modes/tailor-worker.md, fresh context, ONE resume)
   - Worker: surfacers → requirements-matrix.md artifact → compose from inventory → self-gate
     (`check-resume.mjs <md> <jd> --strict`) → stop (no render). Returns one-line status only.

4. GATE  (orchestrator — deterministic floor, already inside the worker's self-gate; re-confirm)
   - `node check-resume.mjs output/<dir>/tailored-<dir>.md jds/<slug>.md --strict` must be all-green
     (0 matrix · 1 lint · 2 coverage · 3 traceability · 4 templating · 5 unused-strengths --strict).
   - LaTeX resume (`latex.source` set, e.g. resume/format-resume.tex): gate the tailored `.tex` directly,
     `node check-resume.mjs output/<dir>/<name>.tex jds/<slug>.md --strict --out-dir output/<dir>`. It converts the
     .tex to markdown (resumeSubheading / resumeProjectHeading / resumeItem) and runs the same gates against
     output/<dir>/requirements-matrix.md.

5. REVIEW  (PANEL — 4 INDEPENDENT subagents in parallel, one lens each; default since 2026-06-16)
   Spawn 4 copies of modes/verifier-fixer.md, each a FRESH context re-reading raw JD + full cv.md, each {{LENS}}=:
   - L1 missing-experience (unused-strengths --strict)
   - L2 generic/templated (lint-templating + swap-test every bullet)
   - L3 honesty/attribution (claim → the RIGHT role's atom; metrics real; findings still valid) — also runs the STEP-1 scripts once
   - L4 hiring-manager read (first-bullet weighting; sharp vs generic; obvious skill missing)
   Merge the 4 punch-lists (dedupe); each returns PASS / RETRY / CRITICAL. True per-lens independence beats one
   agent switching hats — the pricier-but-worth-it option. (Single-agent-all-4-lenses = cheaper fallback for trivial tweaks.)

6. FIX + RE-GATE  (orchestrator or worker)
   - Apply RETRY punch-list to flagged bullets only; re-run check-resume --strict + re-review. Max ~2 loops.
   - CRITICAL (fabrication / cv.md edit / wrong name) → STOP, surface to user.

7. RENDER + EXPORT  (orchestrator — serial)
   - LaTeX resume (`config/profile.yml → latex.source`, e.g. resume/format-resume.tex): the render IS a compile of
     the tailored copy of that file. Tailor it with `modes/latex-tex.md` (prose slots only; preamble, macros,
     headings, dates, companies and titles unchanged) into output/<dir>/<name>.tex, then compile it:
       `node generate-latex.mjs output/<dir>/<name>.tex output/<dir>/<name>.pdf --compile-only --source resume/base-resume.tex`
     Pass the BULLET POOL (resume/base-resume.tex, the file cv.md is generated from) as `--source`, never the
     one-page template itself, so the fact gate only accepts facts that exist in the pool / cv.md.
     Engine: tectonic or pdflatex (generate-latex resolves ./tectonic first). If neither exists, run
     `node install-latex-engine.mjs` (installs tectonic into the repo root) and compile again.
   - Then `node verify-pdf.mjs output/<dir>/<name>.pdf` must print exactly `1 page(s)` (max_pages in
     `config/resume-gates.json` is 1). More than one page: trim bullet text and re-gate (step 4), never shrink
     fonts or margins.
   - Markdown resume (no latex.source): hand the gated markdown to `modes/latex.md` (or `modes/pdf.md`) to render →
     `node verify-pdf.mjs <pdf>` (same page limit).
   - Keep everything in output/<dir>/. Then write review.md (see _definition_of_done.md).
```

## When to use vs single-pass
- **Use** for a batch (2+ resumes) or any resume where quality matters and you want the independent review.
- **Single-pass is fine** for a trivial tweak to an already-built resume. The pipeline is opt-in, not mandatory.

## Pilot protocol (until trusted)
First real use: build the resume BOTH ways (pipeline + current single-pass), compare quality/coverage/cost
with the user, adopt as default only if it clearly wins. Keep the user in the loop; dial down review only
after it proves out (the "slowly eliminate interaction" trajectory).

## Zero-regression contract
- `check-resume.mjs` / `unused-strengths.mjs`: the `--strict` step is OFF by default — existing runs unchanged.
- `tailor-worker.md` / `verifier-fixer.md`: extended, invoked only by this pipeline.
- cv.md, data, existing resumes, all other gates: untouched. The single-pass path remains the fallback.
