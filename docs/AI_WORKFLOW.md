# AI Build Workflow

ReplyOps Studio was built as a small agent-skill product, not as a generic automation script.

## Working Pattern

1. Define the user-facing conversation first.
2. Turn the conversation into a small CLI contract.
3. Keep provider details behind adapters.
4. Add scenario fixtures that simulate realistic user turns.
5. Verify the flow with tests before polishing docs.

## Skill Design Rules

- The skill follows the user's language and keeps the same operator style across languages.
- The CLI remains hidden during normal operation.
- Diagnostics are opt-in.
- Sending requires explicit approval.
- Batch sending requires an extra confirmation.
- Scenario data is fixture-driven, so new demos can be added without writing new shell scripts.

## Why The History Was Squashed

The private working history contained planning notes, local demo artifacts, and tool-specific scaffolding. For a public portfolio repository, a curated initial commit is clearer: the code, tests, docs, and scenario fixtures show the result; this document explains the AI-assisted process without exposing noisy local context.
