#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1 && [[ -x /tmp/replyops-npm-bin/npm ]]; then
  export PATH="/tmp/replyops-npm-bin:$PATH"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to verify Phase 2." >&2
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

./bin/replyops init --source sqlite --yes
./bin/replyops status
./bin/replyops db init
./bin/replyops db seed
./bin/replyops sync --sample --recent 20
./bin/replyops sync --sample --lead sample-lead-1
./bin/replyops sync --sample --leads sample-lead-1,sample-lead-2

./bin/replyops init --source airtable --yes >/dev/null
set +e
missing_credentials_output="$(./bin/replyops sync --recent 20 2>&1)"
missing_credentials_status=$?
set -e

if [[ "$missing_credentials_status" -eq 0 ]]; then
  echo "Expected missing-credential sync to fail." >&2
  exit 1
fi

if grep -E "AIRTABLE_PAT|AIRTABLE_BASE_ID|Activity|Leads|record|api|https?://" <<<"$missing_credentials_output" >/dev/null; then
  echo "Normal missing-credential output leaked provider or secret details:" >&2
  echo "$missing_credentials_output" >&2
  exit 1
fi

field_matches="$(
  rg -n "Activity ID|Reply Intent|Lead Status|Occurred At|Lead ID|Message ID|Thread ID|Last Sent At|Next Action At|Personalization Brief|Contact Name" src test || true
)"
unexpected_field_matches="$(
  grep -vE "^(src/plugins/airtable-plugin.ts|test/airtable-plugin.test.ts):" <<<"$field_matches" || true
)"

if [[ -n "$unexpected_field_matches" ]]; then
  echo "Airtable field names leaked outside the Airtable plugin boundary:" >&2
  echo "$unexpected_field_matches" >&2
  exit 1
fi

unset REPLYOPS_HOME
unset REPLYOPS_DB_PATH

npm test -- --run \
  test/config.test.ts \
  test/db.test.ts \
  test/plugins.test.ts \
  test/airtable-plugin.test.ts \
  test/sync.test.ts \
  test/errors.test.ts \
  test/journeys.test.ts

npm run typecheck

echo "Phase 2 verification passed."
