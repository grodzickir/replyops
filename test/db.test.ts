import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openDatabase, resolveDatabasePath, type ReplyOpsDatabase } from "../src/db/connection.js";
import { listTables, migrate } from "../src/db/migrations.js";
import {
  findLeadByEmail,
  findLeadsByEmails,
  findLeadsByExternalIds,
  getSyncCursor,
  listActivityForLeadIds,
  listRecentReplies,
  listRepliesForLeadIds,
  listSentMessagesForLeadIds,
  listTemplates,
  recordSyncRun,
  saveSourceConfig,
  setSetting,
  setSyncCursor,
  upsertLead,
  upsertLeadActivity,
  upsertReply,
  upsertSentMessage,
  upsertTemplate,
} from "../src/db/repositories.js";
import type { Lead, Reply } from "../src/domain/types.js";
import { run } from "../src/cli.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((tempPath) => rm(tempPath, { recursive: true, force: true })));
});

async function createTempDatabasePath(): Promise<string> {
  const tempDir = await mkdtemp(path.join(tmpdir(), "replyops-db-"));
  tempPaths.push(tempDir);
  return path.join(tempDir, "nested", "replyops.sqlite");
}

function withDatabase<T>(databasePath: string, callback: (db: ReplyOpsDatabase) => T): T {
  const db = openDatabase(databasePath);

  try {
    return callback(db);
  } finally {
    db.close();
  }
}

describe("ReplyOps SQLite connection", () => {
  it("resolves database paths from config, env, then the local default", () => {
    expect(resolveDatabasePath({ databasePath: "custom.sqlite" })).toContain("custom.sqlite");
    expect(resolveDatabasePath(null, { REPLYOPS_DB_PATH: "env.sqlite" })).toContain("env.sqlite");
    expect(resolveDatabasePath(null)).toContain(".replyops/replyops.sqlite");
  });

  it("creates parent directories when opening a database", async () => {
    const databasePath = await createTempDatabasePath();

    withDatabase(databasePath, (db) => {
      migrate(db);
    });

    expect(existsSync(databasePath)).toBe(true);
  });
});

describe("ReplyOps SQLite migrations", () => {
  it("creates the local schema idempotently", async () => {
    const databasePath = await createTempDatabasePath();

    withDatabase(databasePath, (db) => {
      migrate(db);
      migrate(db);

      expect(listTables(db)).toEqual([
        "lead_activities",
        "leads",
        "replies",
        "sent_messages",
        "settings",
        "source_configs",
        "sync_cursors",
        "sync_runs",
        "templates",
      ]);
    });
  });
});

describe("ReplyOps repositories", () => {
  it("supports recent replies and lead-centric reads", async () => {
    const databasePath = await createTempDatabasePath();

    withDatabase(databasePath, (db) => {
      migrate(db);
      migrate(db);
      seedRepositoryRows(db);

      expect(findLeadByEmail(db, "ALINA@example.com")?.id).toBe("lead-1");
      expect(findLeadsByEmails(db, ["alina@example.com", "bogdan@example.com"]).map((lead) => lead.id)).toEqual([
        "lead-1",
        "lead-2",
      ]);
      expect(findLeadsByExternalIds(db, "sample", ["external-lead-1"]).map((lead) => lead.email)).toEqual([
        "alina@example.com",
      ]);

      expect(listRecentReplies(db, 2).map((reply) => reply.sentiment)).toEqual(["neutral", "positive"]);
      expect(listRepliesForLeadIds(db, ["lead-1"]).map((reply) => reply.id)).toEqual(["reply-2", "reply-1"]);
      expect(listActivityForLeadIds(db, ["lead-1"])).toMatchObject([
        {
          id: "activity-1",
          metadata: { channel: "email" },
        },
      ]);
      expect(listSentMessagesForLeadIds(db, ["lead-1"])).toMatchObject([
        {
          id: "sent-1",
          toEmail: "alina@example.com",
        },
      ]);
      expect(getSyncCursor(db, "sample")).toMatchObject({
        source: "sample",
        cursor: "cursor-1",
      });
    });
  });
});

describe("ReplyOps local-primary seed command", () => {
  it("seeds deterministic demo data without external credentials", async () => {
    const databasePath = await createTempDatabasePath();
    const previousHome = process.env.REPLYOPS_HOME;
    const previousDatabasePath = process.env.REPLYOPS_DB_PATH;
    const previousToken = process.env.AIRTABLE_PAT;

    delete process.env.AIRTABLE_PAT;
    process.env.REPLYOPS_HOME = path.dirname(databasePath);
    process.env.REPLYOPS_DB_PATH = databasePath;

    try {
      expect(await run(["db", "seed"])).toBe(0);
      expect(await run(["db", "seed"])).toBe(0);

      withDatabase(databasePath, (db) => {
        expect(countRows(db, "leads")).toBe(2);
        expect(countRows(db, "replies")).toBe(5);
        expect(countRows(db, "templates")).toBe(9);
        expect(listTemplates(db).map((template) => template.category)).toEqual([
          "first_contact",
          "followup_interested",
          "thanks_negative",
          "positive",
          "neutral",
          "negative",
          "ooo",
          "bounce",
          "stale_follow_up",
        ]);
        expect(countRows(db, "lead_activities")).toBe(1);
        expect(countRows(db, "sent_messages")).toBe(1);
        expect(
          listRecentReplies(db, 5)
            .map((reply) => reply.sentiment)
            .sort(),
        ).toEqual(["bounce", "negative", "neutral", "ooo", "positive"]);
        expect(db.prepare("SELECT value FROM settings WHERE key = ?").get("staleLeadDays")).toEqual({ value: "3" });
        expect(db.prepare("SELECT source FROM sync_runs WHERE id = ?").get("demo-sync-run")).toEqual({
          source: "sqlite",
        });
      });
    } finally {
      restoreEnv("REPLYOPS_HOME", previousHome);
      restoreEnv("REPLYOPS_DB_PATH", previousDatabasePath);
      restoreEnv("AIRTABLE_PAT", previousToken);
    }
  });
});

function countRows(db: ReplyOpsDatabase, tableName: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get();
  return Number(row?.count ?? 0);
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }

  process.env[name] = value;
}

function seedRepositoryRows(db: ReplyOpsDatabase): void {
  const now = "2026-04-27T12:00:00.000Z";
  const leads: Lead[] = [
    {
      id: "lead-1",
      email: "alina@example.com",
      name: "Alina",
      company: "Demo Co",
      status: "active",
      sourcePlugin: "sample",
      sourceExternalId: "external-lead-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "lead-2",
      email: "bogdan@example.com",
      name: "Bogdan",
      company: "Example Labs",
      status: "active",
      sourcePlugin: "sample",
      sourceExternalId: "external-lead-2",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const lead of leads) {
    upsertLead(db, lead);
  }

  const replies: Reply[] = [
    {
      id: "reply-1",
      leadId: "lead-1",
      email: "alina@example.com",
      subject: "Interested",
      body: "Tell me more.",
      sentiment: "positive",
      receivedAt: "2026-04-27T10:00:00.000Z",
      sourcePlugin: "sample",
      sourceExternalId: "external-reply-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "reply-2",
      leadId: "lead-1",
      email: "alina@example.com",
      subject: "Follow up",
      body: "Can you send pricing?",
      sentiment: "neutral",
      receivedAt: "2026-04-27T11:00:00.000Z",
      sourcePlugin: "sample",
      sourceExternalId: "external-reply-2",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const reply of replies) {
    upsertReply(db, reply);
  }

  upsertLeadActivity(db, {
    id: "activity-1",
    leadId: "lead-1",
    type: "note",
    summary: "Asked about timing",
    occurredAt: "2026-04-27T09:00:00.000Z",
    metadata: { channel: "email" },
    sourcePlugin: "sample",
    sourceExternalId: "external-activity-1",
    createdAt: now,
    updatedAt: now,
  });

  upsertSentMessage(db, {
    id: "sent-1",
    leadId: "lead-1",
    toEmail: "alina@example.com",
    subject: "Re: Interested",
    body: "Here are the details.",
    status: "sent",
    sentAt: "2026-04-27T08:00:00.000Z",
    sourcePlugin: "sample",
    sourceExternalId: "external-sent-1",
    createdAt: now,
    updatedAt: now,
  });

  upsertTemplate(db, {
    id: "template-1",
    name: "Positive reply",
    category: "reply",
    subject: "Next steps",
    body: "Thanks for the reply.",
    createdAt: now,
    updatedAt: now,
  });

  setSetting(db, {
    key: "staleLeadDays",
    value: "3",
    updatedAt: now,
  });

  saveSourceConfig(db, {
    id: "sample",
    plugin: "sample",
    label: "Sample source",
    config: { mode: "local" },
    createdAt: now,
    updatedAt: now,
  });

  recordSyncRun(db, {
    id: "sync-1",
    source: "sample",
    status: "success",
    startedAt: now,
    completedAt: now,
    message: "Seeded sample rows",
  });

  setSyncCursor(db, {
    source: "sample",
    cursor: "cursor-1",
    updatedAt: now,
  });
}
