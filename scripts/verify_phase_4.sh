#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1 && [[ -x /tmp/replyops-npm-bin/npm ]]; then
  export PATH="/tmp/replyops-npm-bin:$PATH"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to verify Phase 4." >&2
  exit 1
fi

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

export REPLYOPS_HOME="$TEMP_DIR/home"
export REPLYOPS_DB_PATH="$TEMP_DIR/replyops.sqlite"
unset AIRTABLE_PAT
unset AIRTABLE_BASE_ID
unset REPLYOPS_N8N_WEBHOOK_URL
unset REPLYOPS_N8N_AUTH_HEADER

settings_output="$TEMP_DIR/settings.out"
templates_output="$TEMP_DIR/templates.out"
review_output="$TEMP_DIR/review.out"
stale_output="$TEMP_DIR/stale.out"
positive_body="$TEMP_DIR/positive-body.txt"
stale_body="$TEMP_DIR/stale-body.txt"

printf "Smoke positive body\n" >"$positive_body"
printf "Smoke stale body\n" >"$stale_body"

./bin/replyops init --source sqlite --yes
./bin/replyops db init
./bin/replyops sync --sample --lead sample-lead-1
./bin/replyops settings stale-days --set 8 >"$settings_output" 2>&1
./bin/replyops templates list >"$templates_output" 2>&1
./bin/replyops templates update positive --subject "Smoke positive subject" --body-file "$positive_body" >>"$templates_output" 2>&1
./bin/replyops templates update stale_follow_up --subject "Smoke stale subject" --body-file "$stale_body" >>"$templates_output" 2>&1
./bin/replyops stale --now 2026-05-10T12:00:00.000Z >"$stale_output" 2>&1
./bin/replyops sync --sample --recent 20
./bin/replyops review --limit 5 >"$review_output" 2>&1

normal_output="$(cat "$settings_output" "$templates_output" "$review_output" "$stale_output")"

grep -q "Stale lead threshold updated to 8 days." "$settings_output"
grep -q "positive" "$templates_output"
grep -q "stale_follow_up" "$templates_output"
grep -q "Smoke positive body" "$review_output"
grep -q "Smoke stale body" "$stale_output"

if grep -E "AIRTABLE_PAT|AIRTABLE_BASE_ID|REPLYOPS_N8N_WEBHOOK_URL|REPLYOPS_N8N_AUTH_HEADER|webhook|https?://" <<<"$normal_output" >/dev/null; then
  echo "Normal output leaked provider details." >&2
  exit 1
fi

unset REPLYOPS_HOME
unset REPLYOPS_DB_PATH

npm test -- test/settings-templates.test.ts test/journeys.test.ts
npm test
npm run typecheck

echo "Phase 4 verification passed."
