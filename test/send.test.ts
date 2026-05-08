import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import { listSentMessagesForLeadIds, upsertLead } from "../src/db/repositories.js";
import type { Lead } from "../src/domain/types.js";
import { createMockSendService } from "../src/send/mock-send-service.js";
import { createN8nSendService } from "../src/send/n8n-send-service.js";
import { sendApprovedDraft, type SendCommand, type SendService } from "../src/send/send-service.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("send boundary", () => {
  it("sends approved edited drafts through a mock service and records local sent history", async () => {
    await withDatabase(async (db) => {
      seedLead(db);
      const sent = await sendApprovedDraft({
        db,
        sendService: createMockSendService(),
        command: {
          ...baseCommand(),
          body: "Edited by test before approval.",
        },
        now: () => "2026-04-28T12:00:00.000Z",
      });

      expect(sent).toMatchObject({
        leadId: "lead-1",
        toEmail: "alina@example.com",
        body: "Edited by test before approval.",
        status: "sent",
      });
      expect(listSentMessagesForLeadIds(db, ["lead-1"])).toHaveLength(1);
    });
  });

  it("posts the n8n payload through the injected fetch implementation", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ externalId: "n8n-1" }), { status: 200 }),
    );
    const service = createN8nSendService({
      webhookUrl: "https://example.test/webhook",
      authHeader: "Bearer test",
      fetchImpl,
    });

    await expect(service.send(baseCommand())).resolves.toEqual({ status: "sent", externalId: "n8n-1" });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(url).toBe("https://example.test/webhook");
    expect(init).toMatchObject({
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test",
      },
    });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      idempotencyKey: "reply-lead-1-sample-positive-reply",
      leadId: "lead-1",
      replyId: "sample-positive-reply",
      toEmail: "alina@example.com",
      subject: "Re: Interested",
      body: "Final approved body.",
      kind: "reply",
    });
  });

  it("requires explicit approval and does not call the send service without it", async () => {
    await withDatabase(async (db) => {
      seedLead(db);
      const sendService: SendService = {
        send: vi.fn(async () => ({ status: "sent" as const })),
      };
      const command = withoutApproved(baseCommand()) as SendCommand;

      await expect(sendApprovedDraft({ db, sendService, command })).rejects.toThrow(/approved/i);
      expect(sendService.send).not.toHaveBeenCalled();
      expect(listSentMessagesForLeadIds(db, ["lead-1"])).toEqual([]);
    });
  });

  it("does not persist a sent_messages row when the send service fails", async () => {
    await withDatabase(async (db) => {
      seedLead(db);
      const sendService: SendService = {
        send: vi.fn(async () => {
          throw new Error("send failed");
        }),
      };

      await expect(sendApprovedDraft({ db, sendService, command: baseCommand() })).rejects.toThrow("send failed");
      expect(listSentMessagesForLeadIds(db, ["lead-1"])).toEqual([]);
    });
  });
});

async function withDatabase<T>(callback: (db: ReplyOpsDatabase) => T | Promise<T>): Promise<T> {
  const home = await mkdtemp(path.join(tmpdir(), "replyops-send-"));
  tempPaths.push(home);
  const db = openDatabase(path.join(home, "replyops.sqlite"));

  try {
    migrate(db);
    return await callback(db);
  } finally {
    db.close();
  }
}

function seedLead(db: ReplyOpsDatabase): void {
  upsertLead(db, createLead());
}

function createLead(): Lead {
  return {
    id: "lead-1",
    email: "alina@example.com",
    name: "Alina Nowak",
    company: "Demo Co",
    status: "active",
    createdAt: "2026-04-27T12:00:00.000Z",
    updatedAt: "2026-04-27T12:00:00.000Z",
  };
}

function baseCommand(): SendCommand {
  return {
    leadId: "lead-1",
    replyId: "sample-positive-reply",
    kind: "reply",
    toEmail: "alina@example.com",
    subject: "Re: Interested",
    body: "Final approved body.",
    approved: true,
    idempotencyKey: "reply-lead-1-sample-positive-reply",
  };
}

function withoutApproved(command: SendCommand): SendCommand {
  const { approved: _approved, ...rest } = command;
  return rest as SendCommand;
}
