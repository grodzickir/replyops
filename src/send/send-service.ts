import { createHash } from "node:crypto";

import type { ReplyOpsDatabase } from "../db/connection.js";
import { upsertSentMessage } from "../db/repositories.js";
import type { SentMessage } from "../domain/types.js";

export interface SendCommand {
  leadId: string;
  replyId?: string;
  kind: "reply" | "stale_follow_up" | "first_contact";
  toEmail: string;
  subject: string;
  body: string;
  approved: true;
  idempotencyKey: string;
}

export interface SendResult {
  status: "sent";
  externalId?: string;
}

export interface SendService {
  send(command: SendCommand): Promise<SendResult>;
}

export interface SendApprovedDraftOptions {
  db: ReplyOpsDatabase;
  sendService: SendService;
  command: SendCommand;
  now?: () => string;
}

export function createSendCommandIdempotencyKey(
  command: Pick<SendCommand, "body" | "kind" | "leadId" | "replyId">,
): string {
  const bodyHash = createHash("sha256").update(command.body).digest("hex").slice(0, 16);

  if (command.kind === "reply") {
    const replyId = requiredText(command.replyId, "replyId");
    return `reply:${replyId}:${bodyHash}`;
  }

  if (command.kind === "first_contact") {
    return `first-contact:${requiredText(command.leadId, "leadId")}:${bodyHash}`;
  }

  return `stale:${requiredText(command.leadId, "leadId")}:${bodyHash}`;
}

export async function sendApprovedDraft(options: SendApprovedDraftOptions): Promise<SentMessage> {
  validateSendCommand(options.command);

  const result = await options.sendService.send(options.command);
  const timestamp = options.now?.() ?? new Date().toISOString();

  return upsertSentMessage(options.db, {
    id: options.command.idempotencyKey,
    leadId: options.command.leadId,
    toEmail: options.command.toEmail,
    subject: options.command.subject,
    body: options.command.body,
    status: result.status,
    sentAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    sourcePlugin: "replyops-send",
    sourceExternalId: result.externalId ?? options.command.idempotencyKey,
  });
}

function validateSendCommand(command: SendCommand): void {
  if (command.approved !== true) {
    throw new Error("Send command must be explicitly approved before sending.");
  }

  requiredText(command.leadId, "leadId");
  requiredText(command.toEmail, "toEmail");
  requiredText(command.subject, "subject");
  requiredText(command.body, "body");
  requiredText(command.idempotencyKey, "idempotencyKey");
}

function requiredText(value: string | undefined, field: string): string {
  if (!value || value.trim().length === 0) {
    throw new Error(`Send command requires ${field}.`);
  }

  return value;
}
