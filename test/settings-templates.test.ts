import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "../src/cli.js";

const tempHomes: string[] = [];

interface TestEnv {
  home: string;
  databasePath: string;
}

afterEach(async () => {
  await Promise.all(tempHomes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

describe("ReplyOps settings and templates CLI", () => {
  it("reads and updates the stale lead threshold", async () => {
    const env = await createTestEnv("settings");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["db", "init"])).toBe(0);

      const initialOutput = await captureConsole(async () => {
        expect(await run(["settings", "stale-days"])).toBe(0);
      });
      expect(initialOutput.stdout.join("\n")).toContain("Stale lead threshold: 3 days");

      const updateOutput = await captureConsole(async () => {
        expect(await run(["settings", "stale-days", "--set", "7"])).toBe(0);
      });
      expect(updateOutput.stdout.join("\n")).toContain("Stale lead threshold updated to 7 days.");

      const updatedOutput = await captureConsole(async () => {
        expect(await run(["settings", "stale-days"])).toBe(0);
      });
      expect(updatedOutput.stdout.join("\n")).toContain("Stale lead threshold: 7 days");

      const invalidOutput = await captureConsole(async () => {
        expect(await run(["settings", "stale-days", "--set", "abc"])).toBe(1);
      });
      expect(invalidOutput.stderr.join("\n")).toContain("Podaj dodatnią liczbę całkowitą dni.");

      const invalidDateOutput = await captureConsole(async () => {
        expect(await run(["stale", "--now", "not-a-date"])).toBe(1);
      });
      expect(invalidDateOutput.stderr.join("\n")).toContain("Podaj poprawną datę ISO przez --now.");
    });
  });

  it("lists, shows, updates, and resets local templates", async () => {
    const env = await createTestEnv("templates");

    await withReplyOpsEnv(env, async () => {
      expect(await run(["init", "--source", "sqlite", "--yes"])).toBe(0);
      expect(await run(["db", "init"])).toBe(0);

      const listOutput = await captureConsole(async () => {
        expect(await run(["templates", "list"])).toBe(0);
      });
      const listedTemplates = listOutput.stdout.join("\n");
      for (const category of ["positive", "neutral", "negative", "ooo", "bounce", "stale_follow_up"]) {
        expect(listedTemplates).toContain(category);
      }

      const showOutput = await captureConsole(async () => {
        expect(await run(["templates", "show", "positive"])).toBe(0);
      });
      expect(showOutput.stdout.join("\n")).toContain("Category: positive");
      expect(showOutput.stdout.join("\n")).toContain("Subject:");
      expect(showOutput.stdout.join("\n")).toContain("Body:");

      const bodyFile = path.join(env.home, "positive-body.txt");
      await writeFile(bodyFile, "Custom positive body from settings test.", "utf8");
      const updateOutput = await captureConsole(async () => {
        expect(
          await run([
            "templates",
            "update",
            "positive",
            "--subject",
            "Custom positive subject",
            "--body-file",
            bodyFile,
          ]),
        ).toBe(0);
      });
      expect(updateOutput.stdout.join("\n")).toContain("Template positive updated.");

      const updatedShowOutput = await captureConsole(async () => {
        expect(await run(["templates", "show", "positive"])).toBe(0);
      });
      expect(updatedShowOutput.stdout.join("\n")).toContain("Custom positive subject");
      expect(updatedShowOutput.stdout.join("\n")).toContain("Custom positive body from settings test.");

      const unknownOutput = await captureConsole(async () => {
        expect(
          await run(["templates", "update", "unknown", "--subject", "Nope", "--body-file", bodyFile]),
        ).toBe(1);
      });
      expect(unknownOutput.stderr.join("\n")).toContain("Unknown template category.");

      const resetOutput = await captureConsole(async () => {
        expect(await run(["templates", "reset", "--yes"])).toBe(0);
      });
      expect(resetOutput.stdout.join("\n")).toContain("Starter templates restored.");
    });
  });
});

async function createTestEnv(name: string): Promise<TestEnv> {
  const home = await mkdtemp(path.join(tmpdir(), `replyops-${name}-`));
  tempHomes.push(home);
  return {
    home,
    databasePath: path.join(home, "replyops.sqlite"),
  };
}

async function withReplyOpsEnv<T>(env: TestEnv, callback: () => Promise<T>): Promise<T> {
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
