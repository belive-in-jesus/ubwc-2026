#!/usr/bin/env bash
# UBWC automation loop, run by .github/workflows/ubwc-elimination.yml.
#
# One cycle = pull latest repository state -> import finished Battles ->
# approvals/eliminations -> commit + push data -> open/close alert issue.
#
# Outside the event window a single cycle runs. Inside the window the run keeps
# polling every POLL_SECONDS for up to WATCH_MINUTES and then re-dispatches the
# workflow, because GitHub only starts scheduled runs a few times per day.
#
# Required env: GH_TOKEN, RUN_URL, WORKFLOW_FILE, REF_NAME (set by the workflow).
set -uo pipefail

POLL_SECONDS="${POLL_SECONDS:-180}"
WATCH_MINUTES="${WATCH_MINUTES:-330}"
LABEL="ubwc-automation-alert"
DATA_FILES="data/results.json data/config.json data/elimination.json"
started=$(date +%s)
deadline=$((started + WATCH_MINUTES * 60))
last_ok=1

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

sync_repo() {
  # Pick up organizer commits (e.g. manual approvals) made while this run polls.
  git pull --rebase --quiet || { echo "git pull failed"; return 1; }
}

commit_and_push() {
  if git diff --quiet -- $DATA_FILES; then
    return 0
  fi
  git add $DATA_FILES
  git commit -q -m "Update UBWC results and elimination state"
  for attempt in 1 2 3 4; do
    if git push -q; then echo "Pushed data update."; return 0; fi
    sleep $((attempt * 5))
    git pull --rebase --quiet || return 1
  done
  return 1
}

open_alert() {
  local reason number body
  gh label create "$LABEL" --color B60205 --description "UBWC automation needs organizer attention" --force >/dev/null 2>&1 || true
  reason=$(grep -E "SAFETY STOP|STOPPED|Error|failed" cycle.log 2>/dev/null | tail -n 5)
  [ -n "$reason" ] || reason="The automation failed before a reason was logged. Open the run log."
  number=$(gh issue list --label "$LABEL" --state open --json number --jq '.[0].number // empty' 2>/dev/null)
  body=$(printf 'The UBWC automation stopped and needs organizer review.\n\n**Reason:**\n```\n%s\n```\n\nRun: %s\n\nThe automation keeps checking. This issue is closed automatically once a cycle succeeds again.' "$reason" "$RUN_URL")
  if [ -z "$number" ]; then
    gh issue create --title "UBWC automation stopped – organizer review needed" --label "$LABEL" --body "$body" >/dev/null \
      && echo "Opened alert issue."
  elif ! gh issue view "$number" --json body,comments --jq '[.body] + [.comments[].body] | join("\n")' 2>/dev/null \
        | grep -qF -- "$(printf '%s' "$reason" | tail -n 1)"; then
    gh issue comment "$number" --body "$body" >/dev/null && echo "Commented on alert issue #$number."
  fi
}

close_alerts() {
  local number
  for number in $(gh issue list --label "$LABEL" --state open --json number --jq '.[].number' 2>/dev/null); do
    gh issue close "$number" --comment "The automation completed a cycle successfully again: $RUN_URL" >/dev/null \
      && echo "Closed alert issue #$number."
  done
}

cycle() {
  local ok=1
  : > cycle.log
  echo "=== UBWC automation cycle $(date -u +%Y-%m-%dT%H:%M:%SZ) ===" | tee -a cycle.log
  sync_repo 2>&1 | tee -a cycle.log || ok=0
  node scripts/import-results.mjs --apply 2>&1 | tee -a cycle.log || ok=0
  node scripts/sync-eliminations.mjs --apply 2>&1 | tee -a cycle.log || ok=0
  commit_and_push 2>&1 | tee -a cycle.log || ok=0
  cat cycle.log >> automation.log
  if [ "$ok" = 1 ]; then
    [ "$last_ok" = 1 ] && [ -n "${ALERTS_CHECKED:-}" ] || close_alerts
    ALERTS_CHECKED=1
  else
    open_alert
    ALERTS_CHECKED=""
  fi
  last_ok=$ok
}

mode=$(node scripts/watch-plan.mjs | head -n 1)
echo "Watch plan: $(node scripts/watch-plan.mjs | tr '\n' ' ')"

cycle
if [ "$mode" = "watch" ]; then
  while [ $(( $(date +%s) + POLL_SECONDS )) -lt "$deadline" ]; do
    sleep "$POLL_SECONDS"
    cycle
    [ "$(node scripts/watch-plan.mjs | head -n 1)" = "watch" ] || break
  done
  if [ "$(node scripts/watch-plan.mjs | head -n 1)" = "watch" ]; then
    # Hand over to a fresh run; it waits in the concurrency queue until this one ends.
    gh workflow run "$WORKFLOW_FILE" --ref "$REF_NAME" -f mode=apply \
      && echo "Re-dispatched the automation to continue live watching."
  fi
fi

[ "$last_ok" = 1 ]
