import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "../src/cli.js";
import { loadReplyOpsConfig } from "../src/config/store.js";
import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import {
  listActivityForLeadIds,
  listRecentReplies,
  listSentMessagesForLeadIds,
} from "../src/db/repositories.js";
import { createSamplePlugin } from "../src/plugins/sample-plugin.js";
import { syncSource } from "../src/sync/sync-service.js";

const tempHomes: string[] = [];

interface JourneyEnv {
  home: string;
  databasePath: string;
}

afterEach(async () => {
  await Promise.all(tempHomes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

describe("ReplyOps mocked journeys", () => {
  it("init-sqlite-primary creates isolated local config", async () => {
    const env = await createJourneyEnv("init-sqlite-primary");

    await withReplyOpsEnv(env, async () => {
      const output = await captureConsole(async () => {
        expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      });

      const config = await loadReplyOpsConfig();
      expect(config).toMatchObject({
        sourceOfTruth: "sqlite",
        activeSource: "sqlite",
        databasePath: env.databasePath,
      });
      expect(config?.sources.sqlite.config.databasePath).toBe(env.databasePath);

      const stdout = output.stdout.join("\n");
      expect(stdout).toContain("Real email delivery stays disabled until n8n is configured.");
      expect(stdout).toContain("docs/replyops-studio/n8n-send-webhook.md");
      expect(stdout).toContain("Agents should run replyops doctor first");
    });
  });

  it("init-airtable-missing-credentials reports a safe setup error", async () => {
    const env = await createJourneyEnv("init-airtable-missing-credentials");

    await withReplyOpsEnv(env, async () => {
      delete process.env.AIRTABLE_PAT;
      delete process.env.AIRTABLE_BASE_ID;

      expect(await run(["init", "--source", "airtable", "--yes"])).toBe(0);
      const output = await captureConsole(async () => {
        expect(await run(["status"])).toBe(1);
      });

      expect(output.stderr.at(-1)).toBe(
        "Brakuje dostępu do danych. Uruchom ./bin/replyops sync --debug, żeby zobaczyć szczegóły konfiguracji.",
      );
      expect(output.stderr.join("\n")).not.toContain("AIRTABLE_PAT");
      expect(output.stderr.join("\n")).not.toContain("AIRTABLE_BASE_ID");
    });
  });

  it("sync-sample-recent syncs recent sample replies repeatedly", async () => {
    const env = await createJourneyEnv("sync-sample-recent");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["sync", "--sample", "--recent", "20"])).toBe(0);
      expect(await run(["sync", "--sample", "--recent", "20"])).toBe(0);

      await withDatabase(env.databasePath, (db) => {
        expect(countRows(db, "leads")).toBe(2);
        expect(listRecentReplies(db, 20).map((reply) => reply.id)).toEqual([
          "sample-positive-reply",
          "sample-neutral-reply",
          "sample-negative-reply",
          "sample-ooo-reply",
          "sample-bounce-reply",
        ]);
      });
    });
  });

  it("sync-sample-lead syncs one lead with context", async () => {
    const env = await createJourneyEnv("sync-sample-lead");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["sync", "--sample", "--lead", "sample-lead-1"])).toBe(0);

      await withDatabase(env.databasePath, (db) => {
        expect(countRows(db, "leads")).toBe(1);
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
      });
    });
  });

  it("sync-sample-multi-lead syncs multiple selected leads", async () => {
    const env = await createJourneyEnv("sync-sample-multi-lead");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["sync", "--sample", "--leads", "sample-lead-1,sample-lead-2"])).toBe(0);

      await withDatabase(env.databasePath, (db) => {
        expect(countRows(db, "leads")).toBe(2);
        expect(
          db.prepare("SELECT id FROM leads ORDER BY id").all().map((row) => String(row.id)),
        ).toEqual(["sample-lead-1", "sample-lead-2"]);
      });
    });
  });

  it("sync-sample-activity syncs activity and sent history through the sample source", async () => {
    const env = await createJourneyEnv("sync-sample-activity");

    await withReplyOpsEnv(env, async () => {
      await withDatabase(env.databasePath, (db) => {
        return syncSource({
          db,
          plugin: createSamplePlugin(),
          intent: { type: "activity", leadIds: ["sample-lead-1"], limit: 20 },
        });
      });

      await withDatabase(env.databasePath, (db) => {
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
      });
    });
  });

  it("review-edit-send-records-local-history", async () => {
    const env = await createJourneyEnv("review-edit-send-records-local-history");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["sync", "--sample", "--recent", "20"])).toBe(0);

      const reviewOutput = await captureConsole(async () => {
        expect(await run(["review", "--limit", "5"])).toBe(0);
      });

      const bodyFile = path.join(env.home, "edited-body.txt");
      await writeFile(bodyFile, "Edited by journey test.", "utf8");

      const sendOutput = await captureConsole(async () => {
        expect(
          await run(["send", "--reply", "sample-positive-reply", "--approve", "--body-file", bodyFile, "--mock"]),
        ).toBe(0);
      });

      const sentOutput = await captureConsole(async () => {
        expect(await run(["sent", "--lead", "sample-lead-1"])).toBe(0);
      });

      expect(sendOutput.stdout.join("\n")).toContain("Odpowiedź wysłana i zapisana lokalnie.");
      expect(sentOutput.stdout.join("\n")).toContain("Edited by journey test.");

      const normalOutput = [
        ...reviewOutput.stdout,
        ...reviewOutput.stderr,
        ...sendOutput.stdout,
        ...sendOutput.stderr,
        ...sentOutput.stdout,
        ...sentOutput.stderr,
      ].join("\n");

      for (const forbidden of [
        "n8n",
        "webhook",
        "Airtable",
        "AIRTABLE_PAT",
        "AIRTABLE_BASE_ID",
        "REPLYOPS_N8N_WEBHOOK_URL",
        "REPLYOPS_N8N_AUTH_HEADER",
        "https://",
      ]) {
        expect(normalOutput).not.toContain(forbidden);
      }
    });
  });

  it("settings-and-templates-drive-local-drafts", async () => {
    const env = await createJourneyEnv("settings-and-templates-drive-local-drafts");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["db", "init"])).toBe(0);
      expect(await run(["sync", "--sample", "--lead", "sample-lead-1"])).toBe(0);

      const positiveBodyFile = path.join(env.home, "positive-template.txt");
      await writeFile(positiveBodyFile, "Custom positive body from journey.", "utf8");
      expect(
        await run([
          "templates",
          "update",
          "positive",
          "--subject",
          "Custom positive subject",
          "--body-file",
          positiveBodyFile,
        ]),
      ).toBe(0);

      const staleBodyFile = path.join(env.home, "stale-template.txt");
      await writeFile(staleBodyFile, "Custom stale body from journey.", "utf8");
      expect(
        await run([
          "templates",
          "update",
          "stale_follow_up",
          "--subject",
          "Custom stale subject",
          "--body-file",
          staleBodyFile,
        ]),
      ).toBe(0);

      const staleOutput = await captureConsole(async () => {
        expect(await run(["stale", "--now", "2026-05-01T12:00:00.000Z"])).toBe(0);
      });
      expect(staleOutput.stdout.join("\n")).toContain("Custom stale subject");
      expect(staleOutput.stdout.join("\n")).toContain("Custom stale body from journey.");

      expect(await run(["sync", "--sample", "--recent", "20"])).toBe(0);

      const reviewOutput = await captureConsole(async () => {
        expect(await run(["review", "--limit", "5"])).toBe(0);
      });
      expect(reviewOutput.stdout.join("\n")).toContain("Custom positive subject");
      expect(reviewOutput.stdout.join("\n")).toContain("Custom positive body from journey.");

      expect(await run(["settings", "stale-days", "--set", "10"])).toBe(0);
      const settingsOutput = await captureConsole(async () => {
        expect(await run(["settings", "stale-days"])).toBe(0);
      });
      expect(settingsOutput.stdout.join("\n")).toContain("Stale lead threshold: 10 days");
    });
  });
});

async function createJourneyEnv(name: string): Promise<JourneyEnv> {
  const home = await mkdtemp(path.join(tmpdir(), `replyops-${name}-`));
  tempHomes.push(home);
  return {
    home,
    databasePath: path.join(home, "replyops.sqlite"),
  };
}

async function withReplyOpsEnv<T>(env: JourneyEnv, callback: () => Promise<T>): Promise<T> {
  const previousHome = process.env.REPLYOPS_HOME;
  const previousDatabasePath = process.env.REPLYOPS_DB_PATH;
  const previousToken = process.env.AIRTABLE_PAT;
  const previousBaseId = process.env.AIRTABLE_BASE_ID;
  const previousWebhookUrl = process.env.REPLYOPS_N8N_WEBHOOK_URL;
  const previousWebhookAuth = process.env.REPLYOPS_N8N_AUTH_HEADER;

  process.env.REPLYOPS_HOME = env.home;
  process.env.REPLYOPS_DB_PATH = env.databasePath;
  delete process.env.REPLYOPS_N8N_WEBHOOK_URL;
  delete process.env.REPLYOPS_N8N_AUTH_HEADER;

  try {
    return await callback();
  } finally {
    restoreEnv("REPLYOPS_HOME", previousHome);
    restoreEnv("REPLYOPS_DB_PATH", previousDatabasePath);
    restoreEnv("AIRTABLE_PAT", previousToken);
    restoreEnv("AIRTABLE_BASE_ID", previousBaseId);
    restoreEnv("REPLYOPS_N8N_WEBHOOK_URL", previousWebhookUrl);
    restoreEnv("REPLYOPS_N8N_AUTH_HEADER", previousWebhookAuth);
  }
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

async function captureConsole(callback: () => Promise<void>): Promise<{ stdout: string[]; stderr: string[] }> {
  const originalLog = console.log;
  const originalError = console.error;
  const stdout: string[] = [];
  const stderr: string[] = [];

  console.log = (message?: unknown) => {
    stdout.push(String(message));
  };
  console.error = (message?: unknown) => {
    stderr.push(String(message));
  };

  try {
    await callback();
    return { stdout, stderr };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }

  process.env[name] = value;
}
