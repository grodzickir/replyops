#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1 && [[ -x /tmp/replyops-npm-bin/npm ]]; then
  export PATH="/tmp/replyops-npm-bin:$PATH"
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to verify ReplyOps Studio." >&2
  exit 1
fi

usage() {
  cat <<'USAGE'
Usage:
  npm run verify                 Full current verification gate
  npm run verify -- showcase     Public showcase scenario only
  npm run verify -- review-send  Review and sending diagnostic target
  bash scripts/verify.sh all     Same as npm run verify
  bash scripts/verify.sh showcase
  bash scripts/verify.sh data-sync
  bash scripts/verify.sh review-send
  bash scripts/verify.sh settings-templates
  bash scripts/verify.sh release

Diagnostic targets are named after current product areas, not build phases.
USAGE
}

with_temp_replyops() {
  local temp_dir
  temp_dir="$(mktemp -d)"
  (
    trap 'rm -rf "$temp_dir"' EXIT
    export REPLYOPS_HOME="$temp_dir/home"
    export REPLYOPS_DB_PATH="$temp_dir/replyops.sqlite"
    "$@" "$temp_dir"
  )
}

verify_showcase() {
  test -f scenarios/replyops-showcase/00-fresh-leads.json
  test -f scenarios/replyops-showcase/01-after-first-batch-replies.json
  test -f scenarios/replyops-showcase/02-after-second-round.json

  ./bin/replyops doctor
  npm test -- test/scenarios.test.ts

  echo "ReplyOps showcase verification passed."
}

verify_data_sync_inner() {
  local temp_dir="$1"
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

  echo "Data and sync verification passed."
}

verify_data_sync() {
  with_temp_replyops verify_data_sync_inner
}

verify_review_send_inner() {
  local temp_dir="$1"
  unset AIRTABLE_PAT
  unset AIRTABLE_BASE_ID
  unset REPLYOPS_N8N_WEBHOOK_URL
  unset REPLYOPS_N8N_AUTH_HEADER

  review_output="$temp_dir/review.out"
  stale_output="$temp_dir/stale.out"
  send_output="$temp_dir/send.out"
  sent_output="$temp_dir/sent.out"
  edited_body="$temp_dir/edited-body.txt"

  ./bin/replyops init --source sqlite --yes
  ./bin/replyops sync --sample --lead sample-lead-1
  ./bin/replyops stale --now 2026-05-01T12:00:00.000Z >"$stale_output" 2>&1
  ./bin/replyops sync --sample --recent 20
  ./bin/replyops review --limit 5 >"$review_output" 2>&1
  printf 'Edited by diagnostic verification.\n' >"$edited_body"
  ./bin/replyops send --reply sample-positive-reply --approve --body-file "$edited_body" --mock >"$send_output" 2>&1
  ./bin/replyops sent --lead sample-lead-1 >"$sent_output" 2>&1

  normal_output="$(cat "$review_output" "$stale_output" "$send_output" "$sent_output")"

  grep -q "Nadawca:" "$review_output"
  grep -q "Szkic odpowiedzi:" "$review_output"
  grep -q "Kontakt:" "$stale_output"
  grep -q "Szkic follow-upu:" "$stale_output"
  grep -q "Odpowiedź wysłana i zapisana lokalnie." "$send_output"
  grep -q "Edited by diagnostic verification." "$sent_output"

  if grep -E "AIRTABLE_PAT|AIRTABLE_BASE_ID|REPLYOPS_N8N_WEBHOOK_URL|REPLYOPS_N8N_AUTH_HEADER|webhook|https?://|Activity ID|Reply Intent|Lead Status" <<<"$normal_output" >/dev/null; then
    echo "Normal review/send output leaked provider details:" >&2
    echo "$normal_output" >&2
    exit 1
  fi

  unset REPLYOPS_HOME
  unset REPLYOPS_DB_PATH

  npm test -- test/review.test.ts test/drafts.test.ts test/stale.test.ts test/send.test.ts test/journeys.test.ts
  npm test
  npm run typecheck

  echo "Review and send verification passed."
}

verify_review_send() {
  with_temp_replyops verify_review_send_inner
}

verify_settings_templates_inner() {
  local temp_dir="$1"
  unset AIRTABLE_PAT
  unset AIRTABLE_BASE_ID
  unset REPLYOPS_N8N_WEBHOOK_URL
  unset REPLYOPS_N8N_AUTH_HEADER

  settings_output="$temp_dir/settings.out"
  templates_output="$temp_dir/templates.out"
  review_output="$temp_dir/review.out"
  stale_output="$temp_dir/stale.out"
  positive_body="$temp_dir/positive-body.txt"
  stale_body="$temp_dir/stale-body.txt"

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

  echo "Settings and templates verification passed."
}

verify_settings_templates() {
  with_temp_replyops verify_settings_templates_inner
}

verify_release() {
  ./bin/replyops doctor
  npm test -- test/doctor.test.ts
  rg -n "ReplyOps Studio|chat-first|AI-powered lead analysis|Language-adaptive operation|Example AI Requests|Installing The Agent Skill|Use the replyops skill|npm run verify|npm run verify -- showcase" README.md
  rg -n "Source Of Truth|AGENTS.md|Conversation Contract|Safety Summary|Command Map" .agents/skills/replyops/SKILL.md
  rg -n "Agent Runbook|Start Order|Dependency Recovery|Language Adaptation|Command Map|Reply Review Flow|Decision Gates|Red Lines|n8n Setup Guidance|npm install|vague confirmation" AGENTS.md
  rg -n "Chat-First Demo Transcript|Architecture|SQLite|n8n|explicit approval|spotkania|potwierdzasz" docs/replyops-studio/README.md
  verify_review_send
  verify_settings_templates
  npm test
  npm run typecheck

  echo "Release verification passed."
}

verify_all() {
  ./bin/replyops doctor
  npm test
  npm run typecheck
  verify_showcase

  echo "ReplyOps verification passed."
}

target="${1:-all}"

case "$target" in
  all|full)
    verify_all
    ;;
  showcase)
    verify_showcase
    ;;
  data-sync)
    verify_data_sync
    ;;
  review-send)
    verify_review_send
    ;;
  settings-templates)
    verify_settings_templates
    ;;
  release)
    verify_release
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown verification target: $target" >&2
    usage >&2
    exit 1
    ;;
esac
