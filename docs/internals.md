# ReplyOps Internals

Maintainer-facing notes. Nothing here is needed to evaluate ReplyOps from chat — start at the [README](../README.md) for that.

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

## Verification Targets

The full local gate runs every check:

```bash
npm run verify
```

The fastest way to confirm the public demo story still works is the showcase target:

```bash
npm run verify -- showcase
```

The verification script also accepts named diagnostic targets when debugging a specific product area. These are not user-facing workflows — they are checkpoints for maintainers who want to rerun one area without running the full gate.

```bash
npm run verify -- data-sync
npm run verify -- review-send
npm run verify -- settings-templates
npm run verify -- release
```

| Target | Product area | What it checks now |
|--------|----------------|--------------------|
| `showcase` | post-v1 quick task | Public scenario fixtures and `test/scenarios.test.ts`. |
| `data-sync` | Local Data And Sync | SQLite setup, sample sync, Airtable adapter boundary, secret-safe source errors. |
| `review-send` | Reply Review And Send | Reply review, drafts, stale leads, mock send, and local sent history. |
| `settings-templates` | CLI Settings And Templates | Stale threshold updates, template updates, and template-backed draft output. |
| `release` | GitHub Demo Release | Setup preflight, chat-first skill/docs contracts, review/send and settings/templates gates, tests, and typecheck. |

The old build history used numbered GSD phases, but those numbers are intentionally not exposed as verification targets. The current repo uses product-area names instead.

All tests use temporary directories, temporary SQLite databases, seeded fixtures, and mocked provider behavior.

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
