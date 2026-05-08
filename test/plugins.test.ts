import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import { upsertLead, upsertLeadActivity, upsertReply, upsertSentMessage } from "../src/db/repositories.js";
import type { Lead, Reply } from "../src/domain/types.js";
import { createLocalPlugin } from "../src/plugins/local-plugin.js";
import { createSamplePlugin } from "../src/plugins/sample-plugin.js";
import {
  requireCapability,
  SOURCE_CAPABILITIES,
  UnsupportedSourceCapabilityError,
  type SourceCapability,
  type SourcePlugin,
} from "../src/plugins/source-plugin.js";
import type {
  LeadActivityQuery,
  LeadQuery,
  RecentRepliesQuery,
  SentMessagesQuery,
  SyncCursorQuery,
} from "../src/sync/query-intents.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((tempPath) => rm(tempPath, { recursive: true, force: true })));
});

describe("source plugin contract", () => {
  it("declares workflow capabilities for source access", () => {
    expect(SOURCE_CAPABILITIES).toEqual([
      "recentReplies",
      "leadLookup",
      "multiLeadLookup",
      "leadActivity",
      "sentMessages",
      "incrementalSync",
      "writeBack",
      "localPrimary",
    ]);
  });

  it("requires capabilities before calling optional plugin methods", async () => {
    const plugin: SourcePlugin = {
      id: "minimal",
      label: "Minimal source",
      capabilities: ["recentReplies"],
      healthCheck: async () => ({ status: "ok" }),
    };

    expect(() => requireCapability(plugin, "recentReplies")).not.toThrow();
    expect(() => requireCapability(plugin, "leadLookup")).toThrow(UnsupportedSourceCapabilityError);

    try {
      requireCapability(plugin, "leadLookup");
      throw new Error("Expected unsupported capability error");
    } catch (error) {
      expect(error).toBeInstanceOf(UnsupportedSourceCapabilityError);
      expect((error as UnsupportedSourceCapabilityError).code).toBe("unsupported_capability");
      expect((error as UnsupportedSourceCapabilityError).pluginId).toBe("minimal");
      expect((error as UnsupportedSourceCapabilityError).capability).toBe("leadLookup");
    }
  });

  it("supports recent, lead-centric, activity, sent-message, and cursor query shapes", () => {
    const recent: RecentRepliesQuery = { limit: 20, since: "2026-04-27T10:00:00.000Z" };
    const lead: LeadQuery = { ids: ["lead-1"], emails: ["lead@example.com"], limit: 1 };
    const activity: LeadActivityQuery = { leadIds: ["lead-1"], emails: ["lead@example.com"], limit: 10 };
    const sent: SentMessagesQuery = { leadIds: ["lead-1"], since: "2026-04-27T09:00:00.000Z" };
    const sync: SyncCursorQuery = { cursor: "cursor-1", limit: 50 };
    const capability: SourceCapability = "incrementalSync";

    expect(recent.limit).toBe(20);
    expect(lead.emails).toEqual(["lead@example.com"]);
    expect(activity.leadIds).toEqual(["lead-1"]);
    expect(sent.since).toBe("2026-04-27T09:00:00.000Z");
    expect(sync.cursor).toBe("cursor-1");
    expect(capability).toBe("incrementalSync");
  });
});

describe("sample source plugin", () => {
  it("works without external credentials", async () => {
    const previousToken = process.env.AIRTABLE_PAT;
    delete process.env.AIRTABLE_PAT;

    try {
      const plugin = createSamplePlugin();

      expect(plugin.capabilities).toEqual([
        "recentReplies",
        "leadLookup",
        "multiLeadLookup",
        "leadActivity",
        "sentMessages",
        "incrementalSync",
      ]);
      await expect(plugin.healthCheck()).resolves.toEqual({ status: "ok" });
    } finally {
      restoreEnv("AIRTABLE_PAT", previousToken);
    }
  });

  it("returns deterministic recent replies", async () => {
    const plugin = createSamplePlugin();

    requireCapability(plugin, "recentReplies");
    const replies = await plugin.fetchRecentReplies!({ limit: 5 });

    expect(replies.map((reply) => reply.id)).toEqual([
      "sample-positive-reply",
      "sample-neutral-reply",
      "sample-negative-reply",
      "sample-ooo-reply",
      "sample-bounce-reply",
    ]);
    expect(replies.map((reply) => reply.sentiment)).toEqual(["positive", "neutral", "negative", "ooo", "bounce"]);
  });

  it("loads one or many leads by id or email", async () => {
    const plugin = createSamplePlugin();

    requireCapability(plugin, "leadLookup");
    expect((await plugin.fetchLeads!({ ids: ["sample-lead-1"], limit: 1 })).map((lead) => lead.id)).toEqual([
      "sample-lead-1",
    ]);
    expect((await plugin.fetchLeads!({ emails: ["BOGDAN@example.com"] })).map((lead) => lead.id)).toEqual([
      "sample-lead-2",
    ]);

    requireCapability(plugin, "multiLeadLookup");
    expect((await plugin.fetchLeads!({ ids: ["sample-lead-1", "sample-lead-2"] })).map((lead) => lead.email)).toEqual([
      "alina@example.com",
      "bogdan@example.com",
    ]);
  });

  it("loads lead activity and sent messages", async () => {
    const plugin = createSamplePlugin();

    requireCapability(plugin, "leadActivity");
    expect(await plugin.fetchLeadActivity!({ emails: ["alina@example.com"] })).toMatchObject([
      {
        id: "sample-activity-1",
        leadId: "sample-lead-1",
      },
    ]);

    requireCapability(plugin, "sentMessages");
    expect(await plugin.fetchSentMessages!({ leadIds: ["sample-lead-1"] })).toMatchObject([
      {
        id: "sample-sent-1",
        toEmail: "alina@example.com",
      },
    ]);
  });

  it("returns a deterministic cursor batch", async () => {
    const plugin = createSamplePlugin();

    requireCapability(plugin, "incrementalSync");
    const batch = await plugin.syncSince!({ limit: 2 });

    expect(batch.nextCursor).toBe("sample-cursor-1");
    expect(batch.leads.map((lead) => lead.id)).toEqual(["sample-lead-1", "sample-lead-2"]);
    expect(batch.replies.map((reply) => reply.id)).toEqual(["sample-positive-reply", "sample-neutral-reply"]);
    expect(batch.activities.map((activity) => activity.id)).toEqual(["sample-activity-1"]);
    expect(batch.sentMessages.map((message) => message.id)).toEqual(["sample-sent-1"]);
  });
});

describe("local-primary source plugin", () => {
  it("loads local recent replies and lead records through the plugin contract", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      seedLocalPluginRows(db);
      const plugin = createLocalPlugin({ db });

      expect(plugin.capabilities).toEqual([
        "recentReplies",
        "leadLookup",
        "multiLeadLookup",
        "leadActivity",
        "sentMessages",
        "localPrimary",
      ]);
      await expect(plugin.healthCheck()).resolves.toEqual({ status: "ok" });

      requireCapability(plugin, "recentReplies");
      expect((await plugin.fetchRecentReplies!({ limit: 2 })).map((reply) => reply.id)).toEqual([
        "local-reply-2",
        "local-reply-1",
      ]);

      requireCapability(plugin, "leadLookup");
      expect((await plugin.fetchLeads!({ ids: ["local-lead-1"] })).map((lead) => lead.email)).toEqual([
        "local-alina@example.com",
      ]);

      requireCapability(plugin, "multiLeadLookup");
      expect(
        (await plugin.fetchLeads!({ emails: ["local-alina@example.com", "LOCAL-BOGDAN@example.com"] })).map(
          (lead) => lead.id,
        ),
      ).toEqual(["local-lead-1", "local-lead-2"]);
    });
  });

  it("loads local activity and sent messages through repository-backed queries", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      seedLocalPluginRows(db);
      const plugin = createLocalPlugin({ db });

      requireCapability(plugin, "leadActivity");
      expect(await plugin.fetchLeadActivity!({ emails: ["local-alina@example.com"] })).toMatchObject([
        {
          id: "local-activity-1",
          leadId: "local-lead-1",
        },
      ]);

      requireCapability(plugin, "sentMessages");
      expect(await plugin.fetchSentMessages!({ leadIds: ["local-lead-1"] })).toMatchObject([
        {
          id: "local-sent-1",
          toEmail: "local-alina@example.com",
        },
      ]);
    });
  });
});

async function createTempDatabasePath(): Promise<string> {
  const tempDir = await mkdtemp(path.join(tmpdir(), "replyops-plugin-"));
  tempPaths.push(tempDir);
  return path.join(tempDir, "replyops.sqlite");
}

async function withDatabase<T>(databasePath: string, callback: (db: ReplyOpsDatabase) => Promise<T>): Promise<T> {
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    return await callback(db);
  } finally {
    db.close();
  }
}

function seedLocalPluginRows(db: ReplyOpsDatabase): void {
  const now = "2026-04-27T12:00:00.000Z";
  const leads: Lead[] = [
    {
      id: "local-lead-1",
      email: "local-alina@example.com",
      name: "Local Alina",
      company: "Local Demo Co",
      status: "active",
      sourcePlugin: "local-primary",
      sourceExternalId: "local-lead-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "local-lead-2",
      email: "local-bogdan@example.com",
      name: "Local Bogdan",
      company: "Local Example Labs",
      status: "active",
      sourcePlugin: "local-primary",
      sourceExternalId: "local-lead-2",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const lead of leads) {
    upsertLead(db, lead);
  }

  const replies: Reply[] = [
    {
      id: "local-reply-1",
      leadId: "local-lead-1",
      email: "local-alina@example.com",
      subject: "Interested",
      body: "This sounds useful.",
      sentiment: "positive",
      receivedAt: "2026-04-27T10:00:00.000Z",
      sourcePlugin: "local-primary",
      sourceExternalId: "local-reply-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "local-reply-2",
      leadId: "local-lead-2",
      email: "local-bogdan@example.com",
      subject: "More info",
      body: "Please send details.",
      sentiment: "neutral",
      receivedAt: "2026-04-27T11:00:00.000Z",
      sourcePlugin: "local-primary",
      sourceExternalId: "local-reply-2",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const reply of replies) {
    upsertReply(db, reply);
  }

  upsertLeadActivity(db, {
    id: "local-activity-1",
    leadId: "local-lead-1",
    type: "note",
    summary: "Asked for a short overview.",
    occurredAt: "2026-04-27T10:30:00.000Z",
    metadata: { channel: "email" },
    sourcePlugin: "local-primary",
    sourceExternalId: "local-activity-1",
    createdAt: now,
    updatedAt: now,
  });

  upsertSentMessage(db, {
    id: "local-sent-1",
    leadId: "local-lead-1",
    toEmail: "local-alina@example.com",
    subject: "Re: Interested",
    body: "Here are the details.",
    status: "sent",
    sentAt: "2026-04-27T10:45:00.000Z",
    sourcePlugin: "local-primary",
    sourceExternalId: "local-sent-1",
    createdAt: now,
    updatedAt: now,
  });
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }

  process.env[name] = value;
}
