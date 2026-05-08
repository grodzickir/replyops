# ReplyOps Showcase Scenario

These fixtures drive the public chat-first demo without external services.

Run them in order against a local SQLite workspace:

```bash
./bin/replyops scenario list
./bin/replyops scenario seed replyops-showcase/00-fresh-leads
./bin/replyops scenario simulate replyops-showcase/01-after-first-batch-replies
./bin/replyops scenario simulate replyops-showcase/02-after-second-round
```

Each file is plain JSON. Add a new scenario by creating another JSON fixture under this directory and running it by name.
