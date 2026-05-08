#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1 && [[ -x /tmp/replyops-npm-bin/npm ]]; then
  export PATH="/tmp/replyops-npm-bin:$PATH"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to verify Phase 3." >&2
  exit 1
fi

TEMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TEMP_DIR"
}
trap cleanup EXIT

export REPLYOPS_HOME="$TEMP_DIR/home"
export REPLYOPS_DB_PATH="$TEMP_DIR/replyops.sqlite"
unset AIRTABLE_PAT
unset AIRTABLE_BASE_ID
unset REPLYOPS_N8N_WEBHOOK_URL
unset REPLYOPS_N8N_AUTH_HEADER

review_output="$TEMP_DIR/review.out"
stale_output="$TEMP_DIR/stale.out"
send_output="$TEMP_DIR/send.out"
sent_output="$TEMP_DIR/sent.out"
edited_body="$TEMP_DIR/edited-body.txt"

./bin/replyops init --source sqlite --yes
./bin/replyops sync --sample --lead sample-lead-1
./bin/replyops stale --now 2026-05-01T12:00:00.000Z >"$stale_output" 2>&1
./bin/replyops sync --sample --recent 20
./bin/replyops review --limit 5 >"$review_output" 2>&1
printf 'Edited by phase verification.\n' >"$edited_body"
./bin/replyops send --reply sample-positive-reply --approve --body-file "$edited_body" --mock >"$send_output" 2>&1
./bin/replyops sent --lead sample-lead-1 >"$sent_output" 2>&1

normal_output="$(cat "$review_output" "$stale_output" "$send_output" "$sent_output")"

grep -q "Nadawca:" "$review_output"
grep -q "Szkic odpowiedzi:" "$review_output"
grep -q "Kontakt:" "$stale_output"
grep -q "Szkic follow-upu:" "$stale_output"
grep -q "Odpowiedź wysłana i zapisana lokalnie." "$send_output"
grep -q "Edited by phase verification." "$sent_output"

if grep -E "AIRTABLE_PAT|AIRTABLE_BASE_ID|REPLYOPS_N8N_WEBHOOK_URL|REPLYOPS_N8N_AUTH_HEADER|webhook|https?://|Activity ID|Reply Intent|Lead Status" <<<"$normal_output" >/dev/null; then
  echo "Normal Phase 3 output leaked provider details:" >&2
  echo "$normal_output" >&2
  exit 1
fi

unset REPLYOPS_HOME
unset REPLYOPS_DB_PATH

npm test -- test/review.test.ts test/drafts.test.ts test/stale.test.ts test/send.test.ts test/journeys.test.ts
npm test
npm run typecheck

echo "Phase 3 verification passed."
