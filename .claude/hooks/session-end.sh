#!/bin/bash
# Fires on the Stop event — auto-merges any pending tracker additions so they
# never get orphaned. Resolves the repo root from this script's location.

SCRIPT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if [ -d "$SCRIPT_DIR/batch/tracker-additions" ]; then
  TRACKER_FILES=$(ls "$SCRIPT_DIR/batch/tracker-additions/"*.tsv 2>/dev/null | wc -l)
  if [ "$TRACKER_FILES" -gt 0 ]; then
    # DO NOT auto-merge here (changed 2026-07-02). Auto-merging on EVERY turn-end fired MID-BATCH — before
    # PDFs/status were final and between async worker completions — committing premature `Evaluated/❌` rows
    # and (via merge-tracker's max+1) renumbering them (Casco 265→269). Merge is now an explicit batch-close
    # step (run `node merge-tracker.mjs` when the batch is done). Just remind so TSVs don't silently orphan.
    echo "REMINDER: $TRACKER_FILES un-merged tracker TSV(s) in batch/tracker-additions/ — run 'node merge-tracker.mjs' at batch close (auto-merge disabled to prevent mid-batch renumbering)." >&2
  fi
fi

exit 0
