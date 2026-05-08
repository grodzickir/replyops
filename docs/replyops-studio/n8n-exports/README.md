# n8n Workflow Exports

This directory is reserved for sanitized n8n workflow exports used by ReplyOps Studio.

Recommended file naming:

```text
YYYY-MM-DD-replyops-send-webhook.sanitized.json
```

Before committing an export:

- Remove API keys, OAuth tokens, mailbox credentials, webhook auth values, and personal secrets.
- Keep workflow structure, node names, validation logic, dry-run behavior, and response shape.
- Check that credential references are generic placeholders, not usable secret IDs.
- Verify the exported JSON does not contain `.env.local` values.

Current workflow reference shape:

- Workflow name: `ReplyOps Studio - Send Webhook`
- Workflow ID: keep deployment-specific IDs out of public docs.
- Contract doc: `../n8n-send-webhook.md`

Do not commit raw exports from a live n8n instance until they have been reviewed and sanitized.
