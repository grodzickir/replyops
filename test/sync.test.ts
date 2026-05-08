import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "../src/cli.js";
import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import {
  getSyncCursor,
  listActivityForLeadIds,
  listRecentReplies,
  listSentMessagesForLeadIds,
} from "../src/db/repositories.js";
import type { Lead, Reply } from "../src/domain/types.js";
import { createSamplePlugin } from "../src/plugins/sample-plugin.js";
import type { SourcePlugin } from "../src/plugins/source-plugin.js";
import { syncSource } from "../src/sync/sync-service.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((tempPath) => rm(tempPath, { recursive: true, force: true })));
});

describe("syncSource", () => {
  it("syncs recent replies from the sample plugin into SQLite", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      const result = await syncSource({
        db,
        plugin: createSamplePlugin(),
        intent: { type: "recent", limit: 20 },
      });

      expect(result.counts).toEqual({
        leads: 2,
        replies: 5,
        activities: 0,
        sentMessages: 0,
      });
      expect(listRecentReplies(db, 20).map((reply) => reply.id)).toEqual([
        "sample-positive-reply",
        "sample-neutral-reply",
        "sample-negative-reply",
        "sample-ooo-reply",
        "sample-bounce-reply",
      ]);
      expect(db.prepare("SELECT source, status FROM sync_runs WHERE id = ?").get(result.syncRunId)).toEqual({
        source: "sample",
        status: "success",
      });
    });
  });

  it("syncs lead and leads intent with activity and sent history", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      const plugin = createSamplePlugin();

      await syncSource({ db, plugin, intent: { type: "lead", leadId: "sample-lead-1" } });
      await syncSource({
        db,
        plugin,
        intent: { type: "leads", leadIds: ["sample-lead-1", "sample-lead-2"] },
      });

      expect(listActivityForLeadIds(db, ["sample-lead-1"])).toMatchObject([
        {
          id: "sample-activity-1",
          leadId: "sample-lead-1",
        },
      ]);
      expect(listSentMessagesForLeadIds(db, ["sample-lead-1"])).toMatchObject([
        {
          id: "sample-sent-1",
          toEmail: "alina@example.com",
        },
      ]);
      expect(countRows(db, "leads")).toBe(2);
    });
  });

  it("updates sync_cursors when incremental sync returns a cursor", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      const result = await syncSource({
        db,
        plugin: createSamplePlugin(),
        intent: { type: "since", limit: 2 },
      });

      expect(result.nextCursor).toBe("sample-cursor-1");
      expect(getSyncCursor(db, "sample")).toMatchObject({
        source: "sample",
        cursor: "sample-cursor-1",
      });
    });
  });

  it("syncs a mocked Airtable source through the same plugin service", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      const result = await syncSource({
        db,
        plugin: createMockAirtableSource(),
        intent: { type: "recent", limit: 20 },
      });

      expect(result.source).toBe("airtable");
      expect(result.counts).toMatchObject({ leads: 1, replies: 1 });
      expect(listRecentReplies(db, 20)).toMatchObject([
        {
          id: "airtable-reply-1",
          leadId: "airtable-lead-1",
          email: "airtable-lead@example.com",
        },
      ]);
    });
  });

  it("deduplicates recent reply fallback leads by canonical lead email", async () => {
    const databasePath = await createTempDatabasePath();

    await withDatabase(databasePath, async (db) => {
      const result = await syncSource({
        db,
        plugin: createDuplicateEmailAirtableSource(),
        intent: { type: "recent", limit: 20 },
      });

      expect(result.counts).toMatchObject({ leads: 1, replies: 2 });
      expect(countRows(db, "leads")).toBe(1);
      expect(listRecentReplies(db, 20).map((reply) => reply.leadId)).toEqual([
        "canonical-lead",
        "canonical-lead",
      ]);
    });
  });
});

describe("replyops sync command", () => {
  it("routes recent, lead, and leads sample sync through the CLI", async () => {
    const databasePath = await createTempDatabasePath();
    const previousHome = process.env.REPLYOPS_HOME;
    const previousDatabasePath = process.env.REPLYOPS_DB_PATH;

    process.env.REPLYOPS_HOME = path.dirname(databasePath);
    process.env.REPLYOPS_DB_PATH = databasePath;

    try {
      expect(await run(["sync", "--sample", "--recent", "20"])).toBe(0);
      expect(await run(["sync", "--sample", "--lead", "sample-lead-1"])).toBe(0);
      expect(await run(["sync", "--sample", "--leads", "sample-lead-1,sample-lead-2"])).toBe(0);

      await withDatabase(databasePath, async (db) => {
        expect(countRows(db, "leads")).toBe(2);
        expect(countRows(db, "replies")).toBe(5);
        expect(countRows(db, "lead_activities")).toBe(1);
        expect(countRows(db, "sent_messages")).toBe(1);
      });
    } finally {
      restoreEnv("REPLYOPS_HOME", previousHome);
      restoreEnv("REPLYOPS_DB_PATH", previousDatabasePath);
    }
  });
});

async function createTempDatabasePath(): Promise<string> {
  const tempDir = await mkdtemp(path.join(tmpdir(), "replyops-sync-"));
  tempPaths.push(tempDir);
  return path.join(tempDir, "replyops.sqlite");
}

async function withDatabase<T>(databasePath: string, callback: (db: ReplyOpsDatabase) => T | Promise<T>): Promise<T> {
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    return await callback(db);
  } finally {
    db.close();
  }
}

function countRows(db: ReplyOpsDatabase, tableName: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get();
  return Number(row?.count ?? 0);
}

function createMockAirtableSource(): SourcePlugin {
  const timestamp = "2026-04-27T12:00:00.000Z";
  const lead: Lead = {
    id: "airtable-lead-1",
    email: "airtable-lead@example.com",
    name: "Airtable Lead",
    company: "External Demo",
    status: "active",
    sourcePlugin: "airtable",
    sourceExternalId: "rec-lead-1",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const reply: Reply = {
    id: "airtable-reply-1",
    leadId: lead.id,
    email: lead.email,
    subject: "Interested",
    body: "Let's talk.",
    sentiment: "positive",
    receivedAt: "2026-04-27T11:00:00.000Z",
    sourcePlugin: "airtable",
    sourceExternalId: "rec-reply-1",
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  return {
    id: "airtable",
    label: "Airtable",
    capabilities: ["recentReplies", "leadLookup", "multiLeadLookup", "leadActivity", "sentMessages", "incrementalSync"],
    healthCheck: async () => ({ status: "ok" }),
    fetchRecentReplies: async () => [reply],
    fetchLeads: async () => [lead],
    fetchLeadActivity: async () => [],
    fetchSentMessages: async () => [],
    syncSince: async () => ({
      leads: [lead],
      replies: [reply],
      activities: [],
      sentMessages: [],
      nextCursor: "airtable-cursor-1",
    }),
  };
}

function createDuplicateEmailAirtableSource(): SourcePlugin {
  const timestamp = "2026-04-27T12:00:00.000Z";
  const email = "shared-lead@example.com";
  const lead: Lead = {
    id: "canonical-lead",
    email,
    name: "Shared Lead",
    company: "External Demo",
    status: "active",
    sourcePlugin: "airtable",
    sourceExternalId: "rec-canonical-lead",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const replies: Reply[] = [
    {
      id: "reply-with-activity-lead-1",
      leadId: "activity-lead-1",
      email,
      subject: "First",
      body: "First reply.",
      sentiment: "positive",
      receivedAt: "2026-04-27T11:00:00.000Z",
      sourcePlugin: "airtable",
      sourceExternalId: "rec-reply-1",
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: "reply-with-activity-lead-2",
      leadId: "activity-lead-2",
      email,
      subject: "Second",
      body: "Second reply.",
      sentiment: "neutral",
      receivedAt: "2026-04-27T10:00:00.000Z",
      sourcePlugin: "airtable",
      sourceExternalId: "rec-reply-2",
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ];

  return {
    id: "airtable",
    label: "Airtable",
    capabilities: ["recentReplies", "leadLookup"],
    healthCheck: async () => ({ status: "ok" }),
    fetchRecentReplies: async () => replies,
    fetchLeads: async () => [lead],
  };
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }

  process.env[name] = value;
}
