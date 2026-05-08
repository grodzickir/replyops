#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to verify Phase 5." >&2
  exit 1
fi

./bin/replyops doctor
npm test -- test/doctor.test.ts
rg -n "ReplyOps Studio|chat-first|scripts/verify_phase_5.sh" README.md
rg -n "Natural-language requests|Ask the user before running npm install|explicit approval|Do not show CLI commands by default|vague confirmations|extra batch confirmation|technical jargon" .agents/skills/replyops/SKILL.md
rg -n "Chat-First Demo Transcript|Architecture|SQLite|n8n|explicit approval|spotkania|potwierdzasz" docs/replyops-studio/README.md
scripts/verify_phase_3.sh
scripts/verify_phase_4.sh
npm test
npm run typecheck

echo "Phase 5 verification passed."
