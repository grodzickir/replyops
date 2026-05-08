import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "../src/cli.js";
import { formatUserFacingError } from "../src/errors.js";
import {
  AirtableNetworkError,
  MissingAirtableCredentialsError,
} from "../src/plugins/airtable-plugin.js";
import { UnsupportedSourceCapabilityError } from "../src/plugins/source-plugin.js";

const tempHomes: string[] = [];

afterEach(async () => {
  await Promise.all(tempHomes.splice(0).map((tempPath) => rm(tempPath, { recursive: true, force: true })));
});

describe("formatUserFacingError", () => {
  it("formats missing source credentials for normal and debug output", () => {
    const error = new MissingAirtableCredentialsError();

    expect(formatUserFacingError(error, { debug: false, command: "sync" })).toBe(
      "Brakuje dostępu do danych. Uruchom ./bin/replyops sync --debug, żeby zobaczyć szczegóły konfiguracji.",
    );
    expect(formatUserFacingError(error, { debug: true, command: "sync" })).toBe(
      "Missing AIRTABLE_PAT; set AIRTABLE_PAT or configure AIRTABLE_BASE_ID.",
    );
  });

  it("formats unsupported plugin capability and network failures", () => {
    expect(
      formatUserFacingError(new UnsupportedSourceCapabilityError("sample", "writeBack"), {
        debug: false,
        command: "sync",
      }),
    ).toBe("Wybrane źródło danych nie obsługuje tej operacji.");
    expect(formatUserFacingError(new AirtableNetworkError("socket hang up"), { debug: false, command: "sync" })).toBe(
      "Nie udało się połączyć ze źródłem danych. Sprawdź połączenie i spróbuj ponownie.",
    );
  });

  it("redacts token values in debug messages", () => {
    expect(
      formatUserFacingError(new Error("Request failed with AIRTABLE_PAT=pat_secret_value and Bearer pat_other_secret"), {
        debug: true,
        command: "sync",
      }),
    ).not.toContain("pat_secret");
  });
});

describe("CLI sync and status error handling", () => {
  it("formats sync missing Airtable credentials without leaking provider details in normal mode", async () => {
    const home = await createTempHome();
    const previousHome = process.env.REPLYOPS_HOME;
    const previousDatabasePath = process.env.REPLYOPS_DB_PATH;
    const previousToken = process.env.AIRTABLE_PAT;
    const previousBaseId = process.env.AIRTABLE_BASE_ID;

    process.env.REPLYOPS_HOME = home;
    process.env.REPLYOPS_DB_PATH = path.join(home, "replyops.sqlite");
    delete process.env.AIRTABLE_PAT;
    delete process.env.AIRTABLE_BASE_ID;

    const errors = await captureConsoleError(async () => {
      expect(await run(["init", "--source", "airtable", "--yes"])).toBe(0);
      expect(await run(["sync", "--recent", "20"])).toBe(1);
    });

    expect(errors.at(-1)).toBe(
      "Brakuje dostępu do danych. Uruchom ./bin/replyops sync --debug, żeby zobaczyć szczegóły konfiguracji.",
    );
    expect(errors.join("\n")).not.toContain("AIRTABLE_PAT");

    restoreEnv("REPLYOPS_HOME", previousHome);
    restoreEnv("REPLYOPS_DB_PATH", previousDatabasePath);
    restoreEnv("AIRTABLE_PAT", previousToken);
    restoreEnv("AIRTABLE_BASE_ID", previousBaseId);
  });

  it("formats debug Airtable credential details without printing token values", async () => {
    const home = await createTempHome();
    const previousHome = process.env.REPLYOPS_HOME;
    const previousDatabasePath = process.env.REPLYOPS_DB_PATH;
    const previousToken = process.env.AIRTABLE_PAT;
    const previousBaseId = process.env.AIRTABLE_BASE_ID;

    process.env.REPLYOPS_HOME = home;
    process.env.REPLYOPS_DB_PATH = path.join(home, "replyops.sqlite");
    process.env.AIRTABLE_PAT = "pat_secret_value";
    delete process.env.AIRTABLE_BASE_ID;

    const errors = await captureConsoleError(async () => {
      expect(await run(["init", "--source", "airtable", "--yes"])).toBe(0);
      expect(await run(["sync", "--debug", "--recent", "20"])).toBe(1);
    });

    expect(errors.at(-1)).toBe("Missing AIRTABLE_PAT; set AIRTABLE_PAT or configure AIRTABLE_BASE_ID.");
    expect(errors.join("\n")).not.toContain("pat_secret_value");

    restoreEnv("REPLYOPS_HOME", previousHome);
    restoreEnv("REPLYOPS_DB_PATH", previousDatabasePath);
    restoreEnv("AIRTABLE_PAT", previousToken);
    restoreEnv("AIRTABLE_BASE_ID", previousBaseId);
  });

  it("uses the same formatter for status health failures", async () => {
    const home = await createTempHome();
    const previousHome = process.env.REPLYOPS_HOME;
    const previousToken = process.env.AIRTABLE_PAT;
    const previousBaseId = process.env.AIRTABLE_BASE_ID;

    process.env.REPLYOPS_HOME = home;
    delete process.env.AIRTABLE_PAT;
    delete process.env.AIRTABLE_BASE_ID;

    const errors = await captureConsoleError(async () => {
      expect(await run(["init", "--source", "airtable", "--yes"])).toBe(0);
      expect(await run(["status"])).toBe(1);
    });

    expect(errors.at(-1)).toBe(
      "Brakuje dostępu do danych. Uruchom ./bin/replyops sync --debug, żeby zobaczyć szczegóły konfiguracji.",
    );

    restoreEnv("REPLYOPS_HOME", previousHome);
    restoreEnv("AIRTABLE_PAT", previousToken);
    restoreEnv("AIRTABLE_BASE_ID", previousBaseId);
  });
});

async function createTempHome(): Promise<string> {
  const home = await mkdtemp(path.join(tmpdir(), "replyops-errors-"));
  tempHomes.push(home);
  return home;
}

async function captureConsoleError(callback: () => Promise<void>): Promise<string[]> {
  const originalError = console.error;
  const errors: string[] = [];
  console.error = (message?: unknown) => {
    errors.push(String(message));
  };

  try {
    await callback();
    return errors;
  } finally {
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
