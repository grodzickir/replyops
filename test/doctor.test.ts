import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { run } from "../src/cli.js";

describe("ReplyOps doctor CLI", () => {
  it("reports local setup readiness without exposing secrets", async () => {
    const output = await captureConsole(async () => {
      expect(await run(["doctor"])).toBe(0);
    });

    const stdout = output.stdout.join("\n");
    const stderr = output.stderr.join("\n");
    const combined = `${stdout}\n${stderr}`;

    expect(stdout).toContain("Node.js: ok");
    expect(stdout).toContain("npm: ok");
    expect(stdout).toContain("Project dependencies: ok");
    expect(stdout).toContain("ReplyOps setup is ready.");

    for (const forbidden of [
      "AIRTABLE_PAT",
      "AIRTABLE_BASE_ID",
      "REPLYOPS_N8N_WEBHOOK_URL",
      "REPLYOPS_N8N_AUTH_HEADER",
      "Bearer ",
      "pat",
    ]) {
      expect(combined).not.toContain(forbidden);
    }
  });

  it("locks the missing dependency guidance for AI setup flows", async () => {
    const wrapper = await readFile("bin/replyops", "utf8");
    const cli = await readFile("src/cli.ts", "utf8");

    expect(wrapper).toContain("Ask the user before running npm install.");
    expect(cli).toContain("Ask the user before running npm install.");
  });
});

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
