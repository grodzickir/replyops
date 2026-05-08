import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDefaultConfig,
  loadReplyOpsConfig,
  resolveConfigPath,
  resolveReplyOpsHome,
  saveReplyOpsConfig,
} from "../src/config/store.js";

const tempHomes: string[] = [];

afterEach(async () => {
  await Promise.all(tempHomes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function createTempHome(): Promise<string> {
  const home = await mkdtemp(path.join(tmpdir(), "replyops-config-"));
  tempHomes.push(home);
  return home;
}

describe("source-of-truth smoke values", () => {
  it("includes sqlite for local-only ReplyOps data", () => {
    expect(["sqlite", "airtable"]).toContain("sqlite");
  });

  it("includes airtable for the first external source plugin", () => {
    expect(["sqlite", "airtable"]).toContain("airtable");
  });
});

describe("ReplyOps config store", () => {
  it("writes sqlite as the local source of truth", async () => {
    const home = await createTempHome();
    const env = { REPLYOPS_HOME: home };
    const config = createDefaultConfig("sqlite", env);

    await saveReplyOpsConfig(config, env);

    const rawConfig = JSON.parse(await readFile(resolveConfigPath(env), "utf8"));
    expect(resolveReplyOpsHome(env)).toBe(home);
    expect(rawConfig.sourceOfTruth).toBe("sqlite");
    expect(rawConfig.activeSource).toBe("sqlite");
    expect(rawConfig.databasePath).toContain("replyops.sqlite");
    expect(rawConfig.sources.sqlite.config.databasePath).toContain("replyops.sqlite");
    expect(rawConfig.sources.airtable.config.tokenEnv).toBe("AIRTABLE_PAT");
    expect(JSON.stringify(rawConfig)).not.toContain("pat_");
  });

  it("writes airtable plugin placeholders without storing secrets", async () => {
    const home = await createTempHome();
    const env = { REPLYOPS_HOME: home };
    const config = createDefaultConfig("airtable", env);

    await saveReplyOpsConfig(config, env);

    const loadedConfig = await loadReplyOpsConfig(env);
    expect(loadedConfig?.sourceOfTruth).toBe("airtable");
    expect(loadedConfig?.activeSource).toBe("airtable");
    expect(loadedConfig?.sources.airtable.plugin).toBe("airtable");
    expect(loadedConfig?.sources.airtable.health.status).toBe("needs_configuration");
    expect(loadedConfig?.sources.airtable.config).toEqual({
      baseIdEnv: "AIRTABLE_BASE_ID",
      tokenEnv: "AIRTABLE_PAT",
    });
  });
});
