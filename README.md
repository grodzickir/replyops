# ReplyOps Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.5-green.svg)](https://nodejs.org/)

**Chat-first cold-email operations for AI agents.**

ReplyOps Studio is a small public showcase of how to design an agent skill as a product surface, not as a pile of scripts. The user talks to an AI agent in Polish, asks what needs attention, edits templates in natural language, approves final bodies, and only then sends messages. The CLI is the stable execution layer underneath the conversation.

The core idea: the agent should feel like an operator that understands the workflow, while the implementation remains deterministic, testable, and replaceable.

## What The Demo Covers

The showcase scenario models a real cold-outreach loop:

1. The user asks how many fresh leads are available.
2. The agent suggests sending first-contact messages.
3. The user inspects templates and asks for a looser `first_contact` version with more product benefits.
4. The agent proposes the new body and saves it only after approval.
5. The user sends the first message to the first five leads.
6. A scenario fixture simulates replies after a few days.
7. Three people ask for more details, one rejects, and one stays silent.
8. The agent sends interested follow-ups, thanks the rejection, and prepares a reminder for the silent lead.
9. The user sends the first message to the remaining untouched leads.
10. Another fixture simulates the next round toward meeting booking and further rejections.

The journey is covered by `test/scenarios.test.ts` and data fixtures in `scenarios/replyops-showcase/`.

## Why This Is Interesting

### Skill-First UX

The skill at [`.agents/skills/replyops/SKILL.md`](.agents/skills/replyops/SKILL.md) defines how the agent should behave in conversation:

- hide commands during normal operation,
- answer in Polish,
- avoid provider and credential details,
- show recipient, subject, and final body before real sends,
- ask again before sending to more than two recipients,
- treat vague confirmations like `ok` as content approval, not send approval.

The CLI exists so the skill can do repeatable work. The user-facing product is the conversation.

### Replaceable Data Source

ReplyOps uses a `SourcePlugin` boundary. Airtable is one adapter, but the rest of the system talks to local domain entities, not Airtable records.

```text
src/plugins/
  source-plugin.ts      interface
  airtable-plugin.ts    external source adapter
  sample-plugin.ts      deterministic demo data
  local-plugin.ts       SQLite-only mode
```

### Local SQLite Cache

SQLite stores leads, replies, activities, sent history, templates, settings, sync runs, and source config. The agent can work from local state, so tests and demos do not need real Airtable, n8n, Outlook, or Gmail credentials.

### Human Approval Boundary

ReplyOps can draft and record messages, but real sending stays behind explicit approval. Local tests use the mock send service. Production delivery is delegated to n8n through a documented webhook contract.

### Scenario Fixtures Instead Of Demo Scripts

Scenarios are plain JSON files:

```bash
./bin/replyops scenario list
./bin/replyops scenario seed replyops-showcase/00-fresh-leads
./bin/replyops scenario simulate replyops-showcase/01-after-first-batch-replies
./bin/replyops scenario simulate replyops-showcase/02-after-second-round
```

To add a new story, add another fixture under `scenarios/` and run it by name. No shell script is required for the product path.

## Quick Start

```bash
npm install
./bin/replyops doctor
./bin/replyops init --source sqlite --yes
./bin/replyops db init
./bin/replyops scenario seed replyops-showcase/00-fresh-leads
./bin/replyops leads --fresh
./bin/replyops templates list
```

Local verification and demo sends use `--mock`. Real n8n delivery requires local environment variables that must not be committed.

## Useful Commands

```bash
./bin/replyops leads --fresh
./bin/replyops templates list
./bin/replyops templates show first-contact
./bin/replyops templates update first-contact --subject "Subject" --body-file /tmp/body.txt
./bin/replyops review --limit 10
./bin/replyops stale --now 2026-05-20T12:00:00.000Z
./bin/replyops send --lead <lead-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
./bin/replyops send --reply <reply-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
./bin/replyops send --stale <lead-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
./bin/replyops sent --lead <lead-id>
```

The skill uses these commands internally. They are documented for maintainers and reviewers.

## Architecture

```text
AI chat in Polish
  -> ReplyOps skill
    -> ./bin/replyops
      -> SQLite local state
      -> source adapters
      -> send service
        -> mock in tests
        -> n8n webhook for real delivery
```

Dashboard work is intentionally deferred. This version focuses on proving the chat-first operating model and the skill/CLI boundary.

## Verification

Run the full local gate:

```bash
npm test
npm run typecheck
```

Run the showcase journey only:

```bash
npm test -- test/scenarios.test.ts
```

Legacy phase gates are still available for maintainers:

```bash
scripts/verify_phase_3.sh
scripts/verify_phase_4.sh
scripts/verify_phase_5.sh
```

All tests use temporary directories, temporary SQLite databases, seeded fixtures, and mocked provider behavior.

## Documentation

- [Product walkthrough](docs/replyops-studio/README.md)
- [n8n send webhook contract](docs/replyops-studio/n8n-send-webhook.md)
- [Scenario fixtures](scenarios/replyops-showcase/README.md)
- [AI build workflow](docs/AI_WORKFLOW.md)

## Repository Layout

```text
.agents/skills/replyops/   agent skill used as the product surface
bin/replyops               CLI entry point
docs/replyops-studio/      product and integration documentation
scenarios/                 reusable JSON scenario fixtures
scripts/                   local verification gates
src/                       TypeScript implementation
test/                      vitest coverage and journey tests
```

## Constraints

- User-facing conversation is in Polish.
- Code, commits, file names, and code comments stay in English.
- Secrets and local credentials never enter git.
- Airtable is an adapter, not the product core.
- n8n owns real delivery; ReplyOps owns operator experience and approvals.

## License

MIT. See [`LICENSE`](LICENSE).

## Author

Built by [Ryszard Grodzicki](https://github.com/rgrodzicki) as a showcase of agent-skill design and AI-assisted product development.
