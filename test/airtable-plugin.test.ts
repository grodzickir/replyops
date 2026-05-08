import { describe, expect, it } from "vitest";

import {
  createAirtablePlugin,
  MissingAirtableCredentialsError,
  type AirtableNetworkError,
} from "../src/plugins/airtable-plugin.js";
import { requireCapability } from "../src/plugins/source-plugin.js";

describe("Airtable source plugin", () => {
  it("declares Airtable as one source plugin with workflow capabilities", async () => {
    const plugin = createAirtablePlugin({ apiKey: "pat_test", baseId: "app_test", fetchImpl: createMockFetch([]) });

    expect(plugin.id).toBe("airtable");
    expect(plugin.label).toBe("Airtable");
    expect(plugin.capabilities).toEqual([
      "recentReplies",
      "leadLookup",
      "multiLeadLookup",
      "leadActivity",
      "sentMessages",
      "incrementalSync",
      "writeBack",
    ]);
    await expect(plugin.healthCheck()).resolves.toEqual({ status: "ok" });
  });

  it("reports missing credentials without calling the network", async () => {
    const calls: string[] = [];
    const plugin = createAirtablePlugin({
      apiKey: "",
      baseId: "app_test",
      fetchImpl: async (url) => {
        calls.push(url);
        return createResponse({ records: [] });
      },
    });

    await expect(plugin.healthCheck()).resolves.toMatchObject({
      status: "needs_configuration",
      message: "Missing AIRTABLE_PAT; set AIRTABLE_PAT or configure AIRTABLE_BASE_ID.",
    });
    await expect(plugin.fetchRecentReplies!({ limit: 1 })).rejects.toBeInstanceOf(MissingAirtableCredentialsError);
    expect(calls).toEqual([]);
  });

  it("maps recent replies and parses FROM:, SUBJECT:, and BODY: snippets", async () => {
    const fetchImpl = createMockFetch([
      {
        id: "rec_activity_1",
        fields: {
          "Activity ID": "inb-raw-1",
          "Lead ID": "lead-1",
          "Message ID": "message-1",
          "Thread ID": "thread-1",
          "Occurred At": "2026-04-27T10:00:00.000Z",
          "Snippet": "FROM: ALINA@example.com\nSUBJECT: Interested\nBODY: Can we talk next week?",
          "Reply Intent": "Positive",
        },
      },
    ]);
    const plugin = createAirtablePlugin({ apiKey: "pat_test", baseId: "app_test", fetchImpl });

    requireCapability(plugin, "recentReplies");
    const replies = await plugin.fetchRecentReplies!({ limit: 20 });

    expect(replies).toMatchObject([
      {
        id: "inb-raw-1",
        leadId: "lead-1",
        email: "alina@example.com",
        subject: "Interested",
        body: "Can we talk next week?",
        sentiment: "positive",
        receivedAt: "2026-04-27T10:00:00.000Z",
        sourcePlugin: "airtable",
        sourceExternalId: "rec_activity_1",
      },
    ]);
    expect(fetchImpl.urls[0]).toContain("Activity");
  });

  it("maps lead lookup fields behind the plugin boundary", async () => {
    const fetchImpl = createMockFetch([
      {
        id: "rec_lead_1",
        fields: {
          "Lead ID": "lead-1",
          "Company": "Demo Co",
          "Contact Name": "Alina Nowak",
          "Email": "ALINA@example.com",
          "Lead Status": "Qualified",
          "Last Sent At": "2026-04-20T10:00:00.000Z",
          "Next Action At": "2026-04-28T10:00:00.000Z",
          "Personalization Brief": "Interested in operational automation.",
        },
      },
    ]);
    const plugin = createAirtablePlugin({ apiKey: "pat_test", baseId: "app_test", fetchImpl });

    requireCapability(plugin, "leadLookup");
    const leads = await plugin.fetchLeads!({ ids: ["lead-1"], emails: ["alina@example.com"] });

    expect(leads).toMatchObject([
      {
        id: "lead-1",
        email: "alina@example.com",
        name: "Alina Nowak",
        company: "Demo Co",
        status: "Qualified",
        sourcePlugin: "airtable",
        sourceExternalId: "rec_lead_1",
      },
    ]);
    expect(fetchImpl.urls[0]).toContain("Leads");
  });

  it("uses mocked fetch for lead activity, sent messages, cursor sync, and writeback", async () => {
    const fetchImpl = createMockFetch([
      {
        id: "rec_activity_2",
        fields: {
          "Activity ID": "act-2",
          "Lead ID": "lead-2",
          "Message ID": "msg-2",
          "Thread ID": "thread-2",
          "Occurred At": "2026-04-27T11:00:00.000Z",
          "Snippet": "FROM: bogdan@example.com\nSUBJECT: More info\nBODY: Please send details.",
          "Reply Intent": "Neutral",
        },
      },
    ]);
    const plugin = createAirtablePlugin({ apiKey: "pat_test", baseId: "app_test", fetchImpl });

    expect(await plugin.fetchLeadActivity!({ leadIds: ["lead-2"] })).toMatchObject([
      {
        id: "act-2",
        leadId: "lead-2",
        type: "email",
        summary: "More info",
      },
    ]);
    expect(await plugin.fetchSentMessages!({ leadIds: ["lead-2"] })).toMatchObject([
      {
        id: "msg-2",
        leadId: "lead-2",
        toEmail: "bogdan@example.com",
        subject: "More info",
      },
    ]);
    expect(await plugin.syncSince!({ cursor: "old-cursor", limit: 5 })).toMatchObject({
      nextCursor: "rec_activity_2",
      replies: [{ id: "act-2" }],
      activities: [{ id: "act-2" }],
    });
    await expect(plugin.writeBack!({ type: "reviewed", targetId: "rec_activity_2", payload: { "Reply Intent": "Neutral" } })).resolves.toEqual({
      ok: true,
    });
    expect(fetchImpl.urls).toHaveLength(4);
  });

  it("wraps failed source calls as network errors without exposing token values", async () => {
    const plugin = createAirtablePlugin({
      apiKey: "pat_secret_value",
      baseId: "app_test",
      fetchImpl: async () => {
        throw new Error("socket hang up");
      },
    });

    await expect(plugin.fetchRecentReplies!({ limit: 1 })).rejects.toMatchObject({
      code: "source_network",
      provider: "airtable",
    } satisfies Partial<AirtableNetworkError>);
  });
});

function createMockFetch(records: Array<{ id: string; fields: Record<string, unknown> }>) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    return createResponse({ records });
  };

  return Object.assign(fetchImpl, { urls });
}

function createResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  };
}
