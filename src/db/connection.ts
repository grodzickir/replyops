import { mkdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

import type { ReplyOpsConfig } from "../config/types.js";

export interface ReplyOpsDatabase {
  exec(sql: string): void;
  prepare(sql: string): ReplyOpsStatement;
  close(): void;
}

export interface ReplyOpsStatement {
  run(...params: SqlValue[]): unknown;
  get(...params: SqlValue[]): Record<string, unknown> | undefined;
  all(...params: SqlValue[]): Record<string, unknown>[];
}

export type SqlValue = string | number | bigint | null;

export interface DatabaseEnv {
  REPLYOPS_DB_PATH?: string;
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (databasePath: string) => ReplyOpsDatabase;
};

const DEFAULT_DATABASE_PATH = ".replyops/replyops.sqlite";

export function resolveDatabasePath(
  config: Pick<ReplyOpsConfig, "databasePath"> | null | undefined,
  env: DatabaseEnv = process.env,
): string {
  return path.resolve(config?.databasePath ?? env.REPLYOPS_DB_PATH ?? DEFAULT_DATABASE_PATH);
}

export function openDatabase(databasePath: string): ReplyOpsDatabase {
  mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}
