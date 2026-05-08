import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import { upsertLead, upsertReply, upsertSentMessage } from "../src/db/repositories.js";
import type { Lead, Reply, SentMessage } from "../src/domain/types.js";
import { buildStaleLeadQueue } from "../src/review/stale-service.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("stale lead review queue", () => {
  it("selects leads older than the cutoff and excludes any lead with a newer reply", async () => {
    await withDatabase((db) => {
      seedLeadWithLastSent(db, "stale-lead", "stale@example.com", "2026-04-20T12:00:00.000Z");
      seedLeadWithLastSent(db, "replied-lead", "reply@example.com", "2026-04-20T12:00:00.000Z");
      upsertReply(db, createReply("newer-reply", "replied-lead", "reply@example.com", "2026-04-27T12:00:00.000Z"));

      const queue = buildStaleLeadQueue({
        db,
        now: "2026-04-28T12:00:00.000Z",
        staleDays: 3,
      });

      const leadIds = queue.map((item: { lead: Lead }) => item.lead.id);
      const staleItem = queue.find((item: { lead: Lead }) => item.lead.id === "stale-lead");

      expect(leadIds).toContain("stale-lead");
      expect(staleItem?.lastSentAt).toBe("2026-04-20T12:00:00.000Z");
      expect(leadIds).not.toContain("replied-lead");
    });
  });

  it("returns editable stale_follow_up drafts for every stale item", async () => {
    await withDatabase((db) => {
      seedLeadWithLastSent(db, "stale-lead", "stale@example.com", "2026-04-20T12:00:00.000Z");

      const queue = buildStaleLeadQueue({
        db,
        now: "2026-04-28T12:00:00.000Z",
        staleDays: 3,
      });

      expect(queue).toHaveLength(1);
      expect(queue[0]?.daysSinceLastSent).toBe(8);
      expect(queue[0]?.draft.kind).toBe("stale_follow_up");
      expect(queue[0]?.draft.editable).toBe(true);
    });
  });
});

async function withDatabase<T>(callback: (db: ReplyOpsDatabase) => T | Promise<T>): Promise<T> {
  const home = await mkdtemp(path.join(tmpdir(), "replyops-stale-"));
  tempPaths.push(home);
  const db = openDatabase(path.join(home, "replyops.sqlite"));

  try {
    migrate(db);
    return await callback(db);
  } finally {
    db.close();
  }
}

function seedLeadWithLastSent(db: ReplyOpsDatabase, leadId: string, email: string, sentAt: string): void {
  upsertLead(db, createLead(leadId, email));
  upsertSentMessage(db, createSentMessage(`sent-${leadId}`, leadId, email, sentAt));
}

function createLead(id: string, email: string): Lead {
  return {
    id,
    email,
    name: id === "stale-lead" ? "Stale Lead" : "Replied Lead",
    company: "Demo Co",
    status: "active",
    createdAt: "2026-04-18T12:00:00.000Z",
    updatedAt: "2026-04-18T12:00:00.000Z",
  };
}

function createReply(id: string, leadId: string, email: string, receivedAt: string): Reply {
  return {
    id,
    leadId,
    email,
    subject: "Re: Checking in",
    body: "Thanks, I saw this.",
    sentiment: "neutral",
    receivedAt,
    createdAt: receivedAt,
    updatedAt: receivedAt,
  };
}

function createSentMessage(id: string, leadId: string, toEmail: string, sentAt: string): SentMessage {
  return {
    id,
    leadId,
    toEmail,
    subject: "Checking in",
    body: "Just checking in.",
    status: "sent",
    sentAt,
    createdAt: sentAt,
    updatedAt: sentAt,
  };
}
