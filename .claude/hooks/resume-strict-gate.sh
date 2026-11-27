#!/usr/bin/env bash
# Resume quality gate (Stop hook): blocks turn-end if a recently built tailored resume
# isn't --strict green or lacks a structured review.md. Runs from the project root.
cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}" 2>/dev/null || exit 0
[ -f finalize-batch.mjs ] || exit 0
node finalize-batch.mjs
exit $?   # exit 2 blocks the stop and feeds the reason back
