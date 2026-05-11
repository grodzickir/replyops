# ReplyOps Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.5-green.svg)](https://nodejs.org/)

**Chat-first cold-email operations for AI agents.**

ReplyOps Studio is a small public showcase of how to design an agent skill as a product surface, not as a pile of scripts. The user talks to an AI agent in natural language, asks what needs attention, edits templates conversationally, approves final bodies, and only then sends messages. The CLI is the stable execution layer underneath the conversation.

The core idea: the agent should feel like an operator that understands the workflow, while the implementation remains deterministic, testable, and replaceable.

## Agent-First Mechanisms

ReplyOps is built to show how an AI agent can safely operate a real workflow without exposing implementation details to the user.

- **Readable agent instructions:** [AGENTS.md](AGENTS.md) defines the runbook: what to do first, how to speak to the user, which actions require approval, and which internal commands map to user intents.
- **Chat skill as product surface:** [`.agents/skills/replyops/SKILL.md`](.agents/skills/replyops/SKILL.md) teaches the agent to act like a sales operator, not a technical shell wrapper.
- **AI-powered lead analysis:** the agent can summarize replies, group leads by intent, spot who needs a next step, and propose practical batches of follow-ups.
- **Language-adaptive operation:** the showcase examples are Polish, but the agent should follow the user's language and draft outbound messages in the lead's language or the language explicitly requested by the user.
- **Easy onboarding:** `replyops doctor` checks Node.js, npm, and project dependencies; `replyops init` prints safe next steps, including n8n setup guidance.
- **Configurable operation:** local SQLite demo mode, Airtable-backed source mode, editable templates, stale follow-up thresholds, scenario fixtures, mock sends, and n8n real delivery.
- **Decision gates:** installs, configuration changes, real sends, batch sends, and ambiguous confirmations all require explicit user approval.
- **Red lines:** no secrets in git, no direct Outlook/Gmail sending in this milestone, no real send without recipients/subject/body approval, and no technical jargon in normal user-facing replies.

If you are an AI agent, read [AGENTS.md](AGENTS.md) before doing anything in this repo and follow the runbook there. Start with `replyops doctor` as a preflight check; run `replyops init` only after the environment is ready and ReplyOps has not been initialized yet.

## Example AI Requests

ReplyOps is meant to be operated from chat. The user should ask for outcomes, not commands. The examples below are in English, but the agent contract is language-adaptive.

- "What are the latest replies?"
- "Prepare replies that schedule all interested people for meetings on Friday, every 30 minutes starting at 10:00."
- "Show me the people who sound interested but have not received a concrete next-step proposal yet."
- "Check who should get a reminder today after the first message, and suggest short follow-ups."
- "Summarize leads by priority: people ready for a call first, then undecided replies, then rejections. Suggest what to do with each group."
- "Make this reply more direct and less salesy, but do not send it yet."

## Installing The Agent Skill

The project-local skill lives in [`.agents/skills/replyops/SKILL.md`](.agents/skills/replyops/SKILL.md). It is intentionally small: the detailed operating rules stay in [AGENTS.md](AGENTS.md), so every agent uses the same start order, approval gates, and communication style.

For agents that support project-local skills, open this repository and ask the agent to use the `replyops` skill. The first agent action should be reading [AGENTS.md](AGENTS.md), then running `./bin/replyops doctor`.

For agents that require globally installed skills, install the folder from this repo into the runtime's skill directory:

```bash
mkdir -p ~/.agents/skills
cp -R .agents/skills/replyops ~/.agents/skills/replyops
```

Codex users can also install it into the Codex skills directory:

```bash
mkdir -p ~/.codex/skills
cp -R .agents/skills/replyops ~/.codex/skills/replyops
```

After installation, run the agent from the ReplyOps repository root and say: `Use the replyops skill. Read AGENTS.md and check setup.` The agent should hide technical commands during normal operation, but internally it will start with `./bin/replyops doctor` and guide the user through missing dependencies, initialization, database setup, and n8n configuration.

Do not copy `.env.local` or any real credentials into a skill directory. n8n setup stays local and is documented in [docs/replyops-studio/n8n-send-webhook.md](docs/replyops-studio/n8n-send-webhook.md).

## What The Demo Covers

To launch the local demo from chat, open this repository in your AI agent and send: `Use the replyops skill. Check setup and prepare the local demo. Then show me the latest replies.`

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
- answer in the user's language,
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

Scenarios are plain JSON files. The agent can use them internally to start the demo with fresh leads, simulate replies after the first batch, and continue into the second response round. To add a new story, add another fixture under `scenarios/`; no shell script is required for the product path.

## Quick Start

Open this repository in an AI agent that can read project files and run local tools. Then send:

`Use the replyops skill. Check setup and prepare the local demo. Then show me the latest replies.`

The agent should read [AGENTS.md](AGENTS.md), check whether the local environment is ready, ask before installing missing dependencies, initialize local demo data, and summarize what needs attention. You should not need to type CLI commands during normal use.

No email is sent during the local demo. Real delivery requires n8n setup and explicit approval of recipients, subject, and body; follow [the n8n send webhook contract](docs/replyops-studio/n8n-send-webhook.md) before sending real mail.

## Useful Chat Requests

- "Check setup and prepare a local demo." (setup check, local initialization, demo data)
- "Show me fresh leads and suggest who to contact first." (fresh lead review)
- "Show me the latest replies and group them by priority." (reply sync and review)
- "Prepare replies for everyone interested, but do not send yet." (draft preparation)
- "Schedule all interested leads on Friday starting at 10:00, every 30 minutes." (meeting-slot batching)
- "Who should get a reminder today?" (stale follow-up review)
- "Show me what was already sent to this lead." (sent-history review)
- "Enable real email delivery through n8n." (guided n8n setup)

The skill maps these requests to internal actions and reports back in the user's language.

## Architecture

```text
Language-adaptive AI chat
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
npm run verify
```

Run only the public showcase scenario:

```bash
npm run verify -- showcase
```

This calls the same verification script with the `showcase` target. It checks the reusable demo fixtures in `scenarios/replyops-showcase/` and runs the scenario journey test. It is the fastest way to confirm that the public demo story still works.

The verification script also accepts named diagnostic targets when debugging a specific product area:

```bash
npm run verify -- data-sync
npm run verify -- review-send
npm run verify -- settings-templates
npm run verify -- release
```

These targets are not user-facing workflows; they are checkpoints for maintainers who want to rerun one area without running the full gate.

| Target | Product area | What it checks now |
|--------|----------------|--------------------|
| `showcase` | post-v1 quick task | Public scenario fixtures and `test/scenarios.test.ts`. |
| `data-sync` | Local Data And Sync | SQLite setup, sample sync, Airtable adapter boundary, secret-safe source errors. |
| `review-send` | Reply Review And Send | Reply review, drafts, stale leads, mock send, and local sent history. |
| `settings-templates` | CLI Settings And Templates | Stale threshold updates, template updates, and template-backed draft output. |
| `release` | GitHub Demo Release | Setup preflight, chat-first skill/docs contracts, review/send and settings/templates gates, tests, and typecheck. |

The old build history used numbered GSD phases, but those numbers are intentionally not exposed as verification targets. The current repo uses product-area names instead.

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

## Development Notes

The daily development loop is:

```bash
npm test
npm run typecheck
npm run verify -- showcase
```

Before presenting or publishing the repo, run:

```bash
npm run verify
```

The `.planning/` directory is the AI/GSD build history: roadmap, phase plans, summaries, validation notes, and decisions. It is not needed to run ReplyOps, but it is intentionally kept as portfolio evidence of the planning and verification process.

## Constraints

- User-facing conversation follows the user's language.
- Outbound message drafts follow the lead's language or the language explicitly requested by the user.
- Code, commits, file names, and code comments stay in English.
- Secrets and local credentials never enter git.
- Airtable is an adapter, not the product core.
- n8n owns real delivery; ReplyOps owns operator experience and approvals.

## License

MIT. See [`LICENSE`](LICENSE).

## Author

Built by [Ryszard Grodzicki](https://github.com/rgrodzicki) as a showcase of agent-skill design and AI-assisted product development.
