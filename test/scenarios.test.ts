import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "../src/cli.js";
import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import {
  findTemplateByCategory,
  listFreshLeads,
  listRecentReplies,
  listSentMessagesForLeadIds,
} from "../src/db/repositories.js";

const tempHomes: string[] = [];

interface ScenarioEnv {
  home: string;
  databasePath: string;
}

afterEach(async () => {
  await Promise.all(tempHomes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

describe("ReplyOps showcase scenarios", () => {
  it("drives a chat-first cold outreach journey from data fixtures", async () => {
    const env = await createScenarioEnv("showcase");

    await withReplyOpsEnv(env, async () => {
      const scenarioList = await captureConsole(async () => {
        expect(await run(["scenario", "list"])).toBe(0);
      });
      expect(scenarioList.stdout.join("\n")).toContain("replyops-showcase/00-fresh-leads");

      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["db", "init"])).toBe(0);
      expect(await run(["scenario", "seed", "replyops-showcase/00-fresh-leads"])).toBe(0);

      const freshOutput = await captureConsole(async () => {
        expect(await run(["leads", "--fresh"])).toBe(0);
      });
      expect(freshOutput.stdout.join("\n")).toContain("Świeże leady: 12");
      expect(freshOutput.stdout.join("\n")).toContain("template'u first_contact");

      const templatesOutput = await captureConsole(async () => {
        expect(await run(["templates", "list"])).toBe(0);
      });
      expect(templatesOutput.stdout.join("\n")).toContain("first_contact - First contact");
      expect(templatesOutput.stdout.join("\n")).toContain("followup_interested - Follow-up interested");
      expect(templatesOutput.stdout.join("\n")).toContain("thanks_negative - Thanks negative");

      const casualFirstContactBody = [
        "Cześć, piszę krótko, bo ReplyOps pomaga ogarnąć odpowiedzi z cold maili bez przekopywania inboxa.",
        "W jednym miejscu widać świeże leady, gotowe szkice, status rozmów i bezpieczną wysyłkę dopiero po akceptacji.",
        "Jeśli chcesz, pokażę na krótkim przykładzie, jak skraca to ręczną obsługę follow-upów.",
      ].join("\n\n");
      const firstContactFile = path.join(env.home, "first-contact.txt");
      await writeFile(firstContactFile, casualFirstContactBody, "utf8");
      expect(
        await run([
          "templates",
          "update",
          "first-contact",
          "--subject",
          "Szybsza obsługa odpowiedzi z cold maili",
          "--body-file",
          firstContactFile,
        ]),
      ).toBe(0);

      await withDatabase(env.databasePath, (db) => {
        expect(findTemplateByCategory(db, "first_contact")?.body).toContain("bezpieczną wysyłkę");
      });

      const firstFive = await withDatabase(env.databasePath, (db) => listFreshLeads(db, 5));
      expect(firstFive.map((lead) => lead.id)).toEqual([
        "showcase-lead-01",
        "showcase-lead-02",
        "showcase-lead-03",
        "showcase-lead-04",
        "showcase-lead-05",
      ]);

      for (const lead of firstFive) {
        expect(
          await run([
            "send",
            "--lead",
            lead.id,
            "--approve",
            "--subject",
            "Szybsza obsługa odpowiedzi z cold maili",
            "--body-file",
            firstContactFile,
            "--mock",
          ]),
        ).toBe(0);
      }

      await withDatabase(env.databasePath, (db) => {
        expect(listFreshLeads(db, 20)).toHaveLength(7);
      });

      expect(await run(["scenario", "simulate", "replyops-showcase/01-after-first-batch-replies"])).toBe(0);
      const reviewOutput = await captureConsole(async () => {
        expect(await run(["review", "--limit", "10"])).toBe(0);
      });
      expect(reviewOutput.stdout.join("\n")).toContain("Anita Mazur");
      expect(reviewOutput.stdout.join("\n")).toContain("Bartosz Lewandowski");
      expect(reviewOutput.stdout.join("\n")).toContain("Celina Wójcik");
      expect(reviewOutput.stdout.join("\n")).toContain("Klasyfikacja: Negatywna");

      const interestedBodyFile = path.join(env.home, "followup-interested.txt");
      await writeFile(
        interestedBodyFile,
        String(await withDatabase(env.databasePath, (db) => findTemplateByCategory(db, "followup_interested")?.body)),
        "utf8",
      );
      for (const replyId of ["showcase-reply-01", "showcase-reply-02", "showcase-reply-03"]) {
        expect(
          await run([
            "send",
            "--reply",
            replyId,
            "--approve",
            "--subject",
            "Szczegóły i kolejny krok",
            "--body-file",
            interestedBodyFile,
            "--mock",
          ]),
        ).toBe(0);
      }

      const thanksBodyFile = path.join(env.home, "thanks-negative.txt");
      await writeFile(
        thanksBodyFile,
        String(await withDatabase(env.databasePath, (db) => findTemplateByCategory(db, "thanks_negative")?.body)),
        "utf8",
      );
      expect(
        await run([
          "send",
          "--reply",
          "showcase-reply-04",
          "--approve",
          "--subject",
          "Dziękuję za odpowiedź",
          "--body-file",
          thanksBodyFile,
          "--mock",
        ]),
      ).toBe(0);

      const staleOutput = await captureConsole(async () => {
        expect(await run(["stale", "--now", "2026-05-20T12:00:00.000Z"])).toBe(0);
      });
      expect(staleOutput.stdout.join("\n")).toContain("Ewa Kaczmarek");

      const reminderBodyFile = path.join(env.home, "reminder.txt");
      await writeFile(reminderBodyFile, "Cześć, wracam z krótkim przypomnieniem. Czy temat jest nadal aktualny?", "utf8");
      expect(
        await run([
          "send",
          "--stale",
          "showcase-lead-05",
          "--approve",
          "--subject",
          "Krótkie przypomnienie",
          "--body-file",
          reminderBodyFile,
          "--mock",
        ]),
      ).toBe(0);

      const remainingFresh = await withDatabase(env.databasePath, (db) => listFreshLeads(db, 20));
      for (const lead of remainingFresh) {
        expect(
          await run([
            "send",
            "--lead",
            lead.id,
            "--approve",
            "--subject",
            "Szybsza obsługa odpowiedzi z cold maili",
            "--body-file",
            firstContactFile,
            "--mock",
          ]),
        ).toBe(0);
      }

      expect(await run(["scenario", "simulate", "replyops-showcase/02-after-second-round"])).toBe(0);

      await withDatabase(env.databasePath, (db) => {
        expect(listFreshLeads(db, 20)).toHaveLength(0);
        expect(listRecentReplies(db, 20).map((reply) => reply.id)).toContain("showcase-reply-06");
        expect(listSentMessagesForLeadIds(db, ["showcase-lead-01", "showcase-lead-12"]).length).toBeGreaterThanOrEqual(2);
      });
    });
  });
});

async function createScenarioEnv(name: string): Promise<ScenarioEnv> {
  const home = await mkdtemp(path.join(tmpdir(), `replyops-${name}-`));
  tempHomes.push(home);
  return {
    home,
    databasePath: path.join(home, "replyops.sqlite"),
  };
}

async function withReplyOpsEnv<T>(env: ScenarioEnv, callback: () => Promise<T>): Promise<T> {
  const previousHome = process.env.REPLYOPS_HOME;
  const previousDatabasePath = process.env.REPLYOPS_DB_PATH;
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
