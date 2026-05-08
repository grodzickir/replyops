import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openDatabase, type ReplyOpsDatabase } from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import { createSamplePlugin } from "../src/plugins/sample-plugin.js";
import { buildReviewQueue } from "../src/review/review-service.js";
import { syncSource } from "../src/sync/sync-service.js";

const tempPaths: string[] = [];

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("reply review queue", () => {
  it("returns product-facing review items with classification, next step, and editable drafts", async () => {
    await withSampleDatabase(async (db) => {
      const queue = buildReviewQueue({ db, limit: 20 });

      expect(queue[0]).toMatchObject({
        reply: {
          id: "sample-positive-reply",
          email: "alina@example.com",
          subject: "Interested",
        },
        classificationLabel: "Pozytywna",
        nextStep: "Umów rozmowę",
      });
      expect(queue[0]?.reply.body).toContain("Can we talk next week?");
      expect(queue[0]?.lead?.name).toBe("Alina Nowak");

      for (const item of queue) {
        expect(item.draft.editable).toBe(true);
        expect(item.draft.subject.trim()).not.toBe("");
        expect(item.draft.body.trim()).not.toBe("");
      }
    });
  });

  it("keeps normal review output free of provider implementation details", async () => {
    await withSampleDatabase(async (db) => {
      const rendered = buildReviewQueue({ db, limit: 20 }).map(renderReviewItem).join("\n\n");

      for (const forbidden of [
        "Airtable",
        "n8n",
        "AIRTABLE_PAT",
        "AIRTABLE_BASE_ID",
        "REPLYOPS_N8N_WEBHOOK_URL",
        "https://",
      ]) {
        expect(rendered).not.toContain(forbidden);
      }
    });
  });
});

async function withSampleDatabase<T>(callback: (db: ReplyOpsDatabase) => T | Promise<T>): Promise<T> {
  const home = await mkdtemp(path.join(tmpdir(), "replyops-review-"));
  tempPaths.push(home);
  const db = openDatabase(path.join(home, "replyops.sqlite"));

  try {
    migrate(db);
    await syncSource({
      db,
      plugin: createSamplePlugin(),
      intent: { type: "recent", limit: 20 },
    });
    return await callback(db);
  } finally {
    db.close();
  }
}

function renderReviewItem(item: ReturnType<typeof buildReviewQueue>[number]): string {
  return [
    item.lead?.name,
    item.reply.email,
    item.reply.subject,
    item.reply.body,
    item.classificationLabel,
    item.nextStep,
    item.draft.subject,
    item.draft.body,
  ]
    .filter(Boolean)
    .join("\n");
}
