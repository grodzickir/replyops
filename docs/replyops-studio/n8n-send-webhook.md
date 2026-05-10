# ReplyOps n8n Send Webhook

This document captures the ReplyOps Studio n8n send workflow contract and the generic setup steps another user should follow when wiring the ReplyOps skill to their own automation endpoint.

## Verified Setup Shape

ReplyOps sends approved messages to a published n8n webhook. This public document intentionally describes the contract, not a personal deployment.

Keep deployment-specific values in local environment files:

- `N8N_API_BASE_URL`
- `N8N_API_KEY`
- `REPLYOPS_N8N_WORKFLOW_ID`
- `REPLYOPS_N8N_WEBHOOK_URL`
- `REPLYOPS_N8N_TEST_WEBHOOK_URL`
- `REPLYOPS_N8N_AUTH_HEADER`

Do not print API keys, personal webhook URLs, mailbox addresses, credential names, logs, or screenshots that reveal operational details.

Workflow nodes:

1. `ReplyOps Send Webhook`
2. `Validate ReplyOps Payload`
3. `If Dry Run`
4. `Dry Run Response`
5. `Outlook - Send ReplyOps Message`
6. `Send Response`

Expected behavior:

- Dry run returned HTTP 200.
- `approved: false` is blocked by validation.
- The workflow can be inspected in the n8n UI.
- A direct dry run returns HTTP 200.
- A real send should be tested only with an approved test recipient.

## Runtime Environment Variables

ReplyOps CLI real delivery needs this variable:

```bash
REPLYOPS_N8N_WEBHOOK_URL=https://your-n8n.example/webhook/replyops-send
```

Optional, only if the webhook is protected by an Authorization header:

```bash
REPLYOPS_N8N_AUTH_HEADER="Bearer or other header value"
```

For workflow management or export automation, keep n8n API access in local-only env:

```bash
N8N_API_BASE_URL=https://your-n8n.example
N8N_API_KEY=<local-api-key>
REPLYOPS_N8N_WORKFLOW_ID=<workflow-id>
REPLYOPS_N8N_TEST_WEBHOOK_URL=https://your-n8n.example/webhook-test/replyops-send
```

Never commit those values if they contain secrets. Public webhook URLs may still be sensitive operational details; prefer keeping them in `.env.local` for local demos.

## Webhook Request Contract

The webhook expects `POST` JSON with `content-type: application/json`.

```json
{
  "leadId": "lead-id",
  "replyId": "reply-id",
  "kind": "reply",
  "toEmail": "recipient@example.com",
  "subject": "Subject",
  "body": "Message body",
  "approved": true,
  "idempotencyKey": "unique-key",
  "dryRun": true
}
```

Fields:

| Field | Required | Description |
|-------|----------|-------------|
| `leadId` | yes | Local ReplyOps lead ID. |
| `replyId` | required for `kind: "reply"` | Local ReplyOps reply ID. Omit for stale follow-ups. |
| `kind` | yes | Either `reply` or `stale_follow_up`. |
| `toEmail` | yes | Recipient address used by the mail-sending node. |
| `subject` | yes | Final approved subject. |
| `body` | yes | Final approved message body. |
| `approved` | yes | Must be `true`; false or missing values must be rejected. |
| `idempotencyKey` | yes | Stable key for dedupe and traceability. |
| `dryRun` | optional | When `true`, the workflow returns success without sending Outlook mail. |

ReplyOps CLI currently sends the `SendCommand` fields and uses `--mock` for local no-network verification. The n8n workflow also accepts `dryRun` for direct webhook/API testing.

## Webhook Response Contract

ReplyOps treats any 2xx response as a successful send.

Recommended response:

```json
{
  "externalId": "n8n-execution-or-message-id"
}
```

If `externalId` is omitted, ReplyOps still records the send locally and uses `idempotencyKey` as the source external ID.

Non-2xx responses are treated as failed sends. ReplyOps should not record the message locally when the webhook returns an error status.

## Generic Setup For Other Users

1. Create a new n8n workflow with a Webhook trigger.
2. Set the webhook path to something stable, for example `replyops-send`.
3. Configure the Webhook node for `POST` JSON.
4. Add a validation node that rejects missing required fields and rejects `approved !== true`.
5. Add an optional dry-run branch:
   - If `dryRun === true`, return HTTP 200 with a JSON `externalId`.
   - Do not send mail in this branch.
6. Add the real mail-sending branch:
   - Use `toEmail`, `subject`, and `body` from the webhook payload.
   - Use `idempotencyKey` as a dedupe/tracing value where possible.
7. Return a 2xx JSON response with an `externalId`.
8. Activate/publish the workflow.
9. Store the production webhook URL outside git:
   - `REPLYOPS_N8N_WEBHOOK_URL=<production-webhook-url>`
10. If the webhook uses auth, store the full Authorization header outside git:
    - `REPLYOPS_N8N_AUTH_HEADER=<header-value>`
11. Run local ReplyOps verification with mock sends first:
    - `npm run verify -- review-send`
12. Run a direct n8n dry run against the test or production webhook.
13. Only after explicit user approval, run a real ReplyOps send without `--mock`.

Example dry-run request:

```bash
curl -sS -X POST "$REPLYOPS_N8N_TEST_WEBHOOK_URL" \
  -H 'content-type: application/json' \
  -d '{
    "leadId": "dry-run-lead",
    "replyId": "dry-run-reply",
    "kind": "reply",
    "toEmail": "recipient@example.com",
    "subject": "ReplyOps dry run",
    "body": "This is a dry-run message.",
    "approved": true,
    "idempotencyKey": "dry-run-replyops-001",
    "dryRun": true
  }'
```

Example real ReplyOps send:

```bash
./bin/replyops send --reply <reply-id> --approve --body-file /tmp/replyops-body.txt
```

## Exporting n8n Workflow Config

Use `docs/replyops-studio/n8n-exports/` for sanitized workflow exports.

Before committing an export:

- Remove API keys, OAuth tokens, webhook auth values, and mailbox credentials.
- Remove personal test email addresses unless they are intentionally public demo data.
- Keep node names, validation rules, dry-run branch shape, and non-secret workflow structure.
- Prefer a dated filename, for example `2026-04-29-replyops-send-webhook.sanitized.json`.
- Add a short note in `docs/replyops-studio/n8n-exports/README.md` when adding or updating an export.

Do not store `.env.local`, raw n8n credential exports, or screenshots that expose secrets.
