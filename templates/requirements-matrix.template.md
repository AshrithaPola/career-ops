# Requirements Matrix — {Company} {Role}
<!--
  THE PHASE 0-1 ARTIFACT. One row per JD bullet — nothing silently dropped.
  Save as: output/<dir>/requirements-matrix.md  (co-located with tailored-<dir>.md)
  Gate: `node audit-requirements.mjs output/<dir>/requirements-matrix.md jds/<slug>.md`
        (also runs as step 0 of check-resume.mjs — HARD gate; no matrix, no render)

  RULES (Phase 0-1):
  - jds/<slug>.md MUST be the RAW JD verbatim. NEVER paraphrase/compress it (that is how real
    requirements get dropped before any gate can see them).
  - Tier:   HARD (explicit must-have) | NICE (preferred/bonus). BOILERPLATE bullets ("fast-paced",
            "team player") get a row too, tagged Bucket=BOILERPLATE, so the drop is VISIBLE not silent.
  - Bucket: DIRECT     = specific real CV experience. Source = exact CV item. -> Drafted=yes.
            INFERABLE  = no direct hit but legitimately a REFRAME/synonym of a real sourced atom.
                         Honesty boundary: INFERABLE = reframing of a REAL atom only. If it is really
                         "familiarity / adjacent" (not the same thing), it is NOT inferable — send it to
                         Phase 2 (ask) or a Skills (familiarity) tag. Never an unbacked Experience/Summary claim.
            GAP        = nothing on the CV supports it. -> Phase 2: ask the user (one at a time), set
                         Drafted=asked-yes (then it becomes DIRECT with a source) or asked-no.
            BOILERPLATE= dropped. Drafted=n-a.
  - Source: name the REAL CV item (role / project / engagement / skill line). No source, no bullet.
  - Drafted: yes | no | pending | asked-yes | asked-no | n-a
  - "temp content" = THIS scratch matrix file. It is NOT a licence to invent capability.
  - Phase 1 sourcing must run the inventory surfacers against the FULL cv.md
    (`node match-bullets.mjs jds/<slug>.md`, `node unused-strengths.mjs ...`) so DIRECT pulls the
    STRONGEST/most-specific atom — this fixes both coverage AND same-bullet-everywhere templating.
  - Phase 3: collapse overlapping requirements into single strong bullets (NOT one bullet per row);
    rank by JD weight, draft strongest-first against the 2-3 page budget.
-->

**JD (raw):** jds/{slug}.md
**Resume:** output/{dir}/tailored-{dir}.md

| # | Requirement (from JD bullet) | Tier | Bucket | Source (real CV item) | Drafted |
|---|------------------------------|------|--------|------------------------|---------|
| 1 | {paste JD requirement bullet} | HARD | DIRECT | {role/project/skill line in cv.md} | yes |
| 2 | {preferred bonus item} | NICE | INFERABLE | {real atom it reframes} | yes |
| 3 | {must-have with no CV support} | HARD | GAP | — | asked-no |
| 4 | {fast-paced environment / team player} | NICE | BOILERPLATE | — | n-a |
