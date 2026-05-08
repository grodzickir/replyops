import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { KnownSourceOfTruth, ReplyOpsConfig, SourcePluginConfig } from "./types.js";

export interface ReplyOpsEnv {
  REPLYOPS_HOME?: string;
}

const CONFIG_FILE = "config.json";
const DEFAULT_HOME = ".replyops";

export function resolveReplyOpsHome(env: ReplyOpsEnv = process.env): string {
  return path.resolve(env.REPLYOPS_HOME ?? DEFAULT_HOME);
}

export function resolveConfigPath(env: ReplyOpsEnv = process.env): string {
  return path.join(resolveReplyOpsHome(env), CONFIG_FILE);
}

export async function loadReplyOpsConfig(env: ReplyOpsEnv = process.env): Promise<ReplyOpsConfig | null> {
  try {
    const rawConfig = await readFile(resolveConfigPath(env), "utf8");
    return JSON.parse(rawConfig) as ReplyOpsConfig;
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }

    throw error;
  }
}

export async function saveReplyOpsConfig(
  config: ReplyOpsConfig,
  env: ReplyOpsEnv = process.env,
): Promise<void> {
  const configPath = resolveConfigPath(env);
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function createDefaultConfig(
  sourceOfTruth: KnownSourceOfTruth,
  env: ReplyOpsEnv = process.env,
): ReplyOpsConfig {
  const home = resolveReplyOpsHome(env);
  const databasePath = path.join(home, "replyops.sqlite");
  const sources = createSources(databasePath);

  return {
    version: 1,
    sourceOfTruth,
    activeSource: sourceOfTruth,
    databasePath,
    sources,
  };
}

function createSources(databasePath: string): Record<string, SourcePluginConfig> {
  return {
    sqlite: {
      id: "sqlite",
      sourceOfTruth: "sqlite",
      label: "Local SQLite",
      plugin: "sqlite",
      config: {
        databasePath,
      },
      health: {
        status: "ready",
      },
    },
    airtable: {
      id: "airtable",
      sourceOfTruth: "airtable",
      label: "Airtable",
      plugin: "airtable",
      config: {
        baseIdEnv: "AIRTABLE_BASE_ID",
        tokenEnv: "AIRTABLE_PAT",
      },
      health: {
        status: "needs_configuration",
        requiredEnv: ["AIRTABLE_BASE_ID", "AIRTABLE_PAT"],
        message: "Set Airtable environment variables before syncing.",
      },
    },
  };
}

function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT";
}
