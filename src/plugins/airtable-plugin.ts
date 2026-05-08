import type { Lead, LeadActivity, Reply, ReplySentiment, SentMessage } from "../domain/types.js";
import type { SourcePlugin, SourceSyncBatch, SourceWriteCommand, SourceWriteResult } from "./source-plugin.js";

type FetchImpl = (url: string, init?: AirtableFetchInit) => Promise<AirtableFetchResponse>;

interface AirtableFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

interface AirtableFetchResponse {
  ok: boolean;
  status?: number;
  json(): Promise<unknown>;
}

interface AirtablePluginOptions {
  apiKey?: string | null;
  baseId?: string | null;
  fetchImpl?: FetchImpl;
}

interface AirtableRecord {
  id: string;
  fields: Record<string, unknown>;
}

const AIRTABLE_API_ROOT = "https://api.airtable.com/v0";
const ACTIVITY_TABLE = "Activity";
const LEADS_TABLE = "Leads";
const SOURCE_PLUGIN = "airtable";
const DEFAULT_TIMESTAMP = "1970-01-01T00:00:00.000Z";

const ACTIVITY_FIELDS = {
  activityId: "Activity ID",
  leadId: "Lead ID",
  messageId: "Message ID",
  threadId: "Thread ID",
  occurredAt: "Occurred At",
  snippet: "Snippet",
  replyIntent: "Reply Intent",
} as const;

const LEAD_FIELDS = {
  leadId: "Lead ID",
  company: "Company",
  contactName: "Contact Name",
  email: "Email",
  leadStatus: "Lead Status",
  lastSentAt: "Last Sent At",
  nextActionAt: "Next Action At",
  personalizationBrief: "Personalization Brief",
} as const;

export class MissingAirtableCredentialsError extends Error {
  readonly code = "missing_source_credentials";
  readonly provider = SOURCE_PLUGIN;

  constructor() {
    super("Missing AIRTABLE_PAT; set AIRTABLE_PAT or configure AIRTABLE_BASE_ID.");
    this.name = "MissingAirtableCredentialsError";
  }
}

export class AirtableNetworkError extends Error {
  readonly code = "source_network";
  readonly provider = SOURCE_PLUGIN;

  constructor(message = "Airtable request failed.") {
    super(message);
    this.name = "AirtableNetworkError";
  }
}

export function createAirtablePlugin({ apiKey, baseId, fetchImpl = globalThis.fetch as FetchImpl }: AirtablePluginOptions): SourcePlugin {
  const client = new AirtableClient(apiKey, baseId, fetchImpl);

  return {
    id: SOURCE_PLUGIN,
    label: "Airtable",
    capabilities: [
      "recentReplies",
      "leadLookup",
      "multiLeadLookup",
      "leadActivity",
      "sentMessages",
      "incrementalSync",
      "writeBack",
    ],
    healthCheck: async () => {
      if (!apiKey || !baseId) {
        return {
          status: "needs_configuration",
          message: "Missing AIRTABLE_PAT; set AIRTABLE_PAT or configure AIRTABLE_BASE_ID.",
        };
      }

      return { status: "ok" };
    },
    fetchRecentReplies: async ({ limit, since }) => {
      const records = await client.listRecords(ACTIVITY_TABLE, {
        pageSize: limit,
        filterByFormula: since ? `IS_AFTER({${ACTIVITY_FIELDS.occurredAt}}, '${since}')` : undefined,
        sortField: ACTIVITY_FIELDS.occurredAt,
        sortDirection: "desc",
      });

      return records.map(mapActivityRecordToReply);
    },
    fetchLeads: async ({ ids, emails, limit }) => {
      const records = await client.listRecords(LEADS_TABLE, {
        pageSize: limit ?? Math.max(ids?.length ?? 0, emails?.length ?? 0, 100),
        filterByFormula: leadFilterFormula(ids, emails),
      });

      return records.map(mapLeadRecord);
    },
    fetchLeadActivity: async ({ leadIds, emails, since, limit }) => {
      const leadIdsForQuery = await resolveLeadIds(client, leadIds, emails);
      const records = await client.listRecords(ACTIVITY_TABLE, {
        pageSize: limit ?? Math.max(leadIdsForQuery.length, 100),
        filterByFormula: activityFilterFormula(leadIdsForQuery, since),
        sortField: ACTIVITY_FIELDS.occurredAt,
        sortDirection: "desc",
      });

      return records.map(mapActivityRecordToLeadActivity);
    },
    fetchSentMessages: async ({ leadIds, emails, since, limit }) => {
      const leadIdsForQuery = await resolveLeadIds(client, leadIds, emails);
      const records = await client.listRecords(ACTIVITY_TABLE, {
        pageSize: limit ?? Math.max(leadIdsForQuery.length, 100),
        filterByFormula: activityFilterFormula(leadIdsForQuery, since),
        sortField: ACTIVITY_FIELDS.occurredAt,
        sortDirection: "desc",
      });

      return records.map(mapActivityRecordToSentMessage);
    },
    syncSince: async ({ cursor, since, limit }): Promise<SourceSyncBatch> => {
      const records = await client.listRecords(ACTIVITY_TABLE, {
        pageSize: limit ?? 100,
        filterByFormula: since ? `IS_AFTER({${ACTIVITY_FIELDS.occurredAt}}, '${since}')` : undefined,
        sortField: ACTIVITY_FIELDS.occurredAt,
        sortDirection: "desc",
      });

      return {
        leads: [],
        replies: records.map(mapActivityRecordToReply),
        activities: records.map(mapActivityRecordToLeadActivity),
        sentMessages: [],
        nextCursor: records.at(0)?.id ?? cursor ?? null,
      };
    },
    writeBack: async (command: SourceWriteCommand): Promise<SourceWriteResult> => {
      await client.patchRecord(ACTIVITY_TABLE, command.targetId, command.payload);
      return { ok: true };
    },
  };
}

class AirtableClient {
  constructor(
    private readonly apiKey: string | null | undefined,
    private readonly baseId: string | null | undefined,
    private readonly fetchImpl: FetchImpl,
  ) {}

  async listRecords(table: string, query: Record<string, string | number | undefined>): Promise<AirtableRecord[]> {
    const response = await this.request(table, query);
    return asRecords(response);
  }

  async patchRecord(table: string, recordId: string, fields: Record<string, unknown>): Promise<void> {
    await this.request(`${table}/${encodeURIComponent(recordId)}`, undefined, {
      method: "PATCH",
      body: JSON.stringify({ fields }),
    });
  }

  private async request(
    tablePath: string,
    query?: Record<string, string | number | undefined>,
    init: AirtableFetchInit = {},
  ): Promise<unknown> {
    if (!this.apiKey || !this.baseId) {
      throw new MissingAirtableCredentialsError();
    }

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        params.set(key, String(value));
      }
    }

    const url = `${AIRTABLE_API_ROOT}/${encodeURIComponent(this.baseId)}/${tablePath}${
      params.size > 0 ? `?${params.toString()}` : ""
    }`;

    let response: AirtableFetchResponse;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          ...init.headers,
        },
      });
    } catch (error) {
      throw new AirtableNetworkError(error instanceof Error ? error.message : undefined);
    }

    if (!response.ok) {
      throw new AirtableNetworkError(`Airtable request failed with status ${response.status ?? "unknown"}.`);
    }

    return response.json();
  }
}

function leadFilterFormula(ids: string[] | undefined, emails: string[] | undefined): string | undefined {
  const clauses = [
    ...(ids ?? []).map((id) => `{${LEAD_FIELDS.leadId}}='${escapeFormulaValue(id)}'`),
    ...(emails ?? []).map((email) => `LOWER({${LEAD_FIELDS.email}})='${escapeFormulaValue(email.toLowerCase())}'`),
  ];

  if (clauses.length === 0) {
    return undefined;
  }

  return clauses.length === 1 ? clauses[0] : `OR(${clauses.join(",")})`;
}

function activityFilterFormula(leadIds: string[], since: string | undefined): string | undefined {
  const leadClauses = leadIds.map((leadId) => `{${ACTIVITY_FIELDS.leadId}}='${escapeFormulaValue(leadId)}'`);
  const clauses = [
    leadClauses.length === 0 ? undefined : leadClauses.length === 1 ? leadClauses[0] : `OR(${leadClauses.join(",")})`,
    since ? `IS_AFTER({${ACTIVITY_FIELDS.occurredAt}}, '${escapeFormulaValue(since)}')` : undefined,
  ].filter((clause): clause is string => Boolean(clause));

  if (clauses.length === 0) {
    return undefined;
  }

  return clauses.length === 1 ? clauses[0] : `AND(${clauses.join(",")})`;
}

async function resolveLeadIds(client: AirtableClient, leadIds: string[] | undefined, emails: string[] | undefined): Promise<string[]> {
  const ids = new Set(leadIds ?? []);

  if (emails && emails.length > 0) {
    const leads = await client.listRecords(LEADS_TABLE, { filterByFormula: leadFilterFormula(undefined, emails) });
    for (const lead of leads.map(mapLeadRecord)) {
      ids.add(lead.id);
    }
  }

  return [...ids];
}

function mapLeadRecord(record: AirtableRecord): Lead {
  const leadId = textField(record, LEAD_FIELDS.leadId) || record.id;
  const email = textField(record, LEAD_FIELDS.email).toLowerCase();
  const timestamp = new Date().toISOString();

  return {
    id: leadId,
    email,
    name: textField(record, LEAD_FIELDS.contactName) || null,
    company: textField(record, LEAD_FIELDS.company) || null,
    status: textField(record, LEAD_FIELDS.leadStatus) || "active",
    sourcePlugin: SOURCE_PLUGIN,
    sourceExternalId: record.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function mapActivityRecordToReply(record: AirtableRecord): Reply {
  const snippet = parseSnippet(textField(record, ACTIVITY_FIELDS.snippet));
  const occurredAt = textField(record, ACTIVITY_FIELDS.occurredAt) || DEFAULT_TIMESTAMP;
  const timestamp = new Date().toISOString();
  const activityId = textField(record, ACTIVITY_FIELDS.activityId) || record.id;

  return {
    id: activityId,
    leadId: textField(record, ACTIVITY_FIELDS.leadId) || snippet.from || activityId,
    email: snippet.from,
    subject: snippet.subject,
    body: snippet.body,
    sentiment: mapReplyIntent(textField(record, ACTIVITY_FIELDS.replyIntent)),
    receivedAt: occurredAt,
    sourcePlugin: SOURCE_PLUGIN,
    sourceExternalId: record.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function mapActivityRecordToLeadActivity(record: AirtableRecord): LeadActivity {
  const snippet = parseSnippet(textField(record, ACTIVITY_FIELDS.snippet));
  const occurredAt = textField(record, ACTIVITY_FIELDS.occurredAt) || DEFAULT_TIMESTAMP;
  const timestamp = new Date().toISOString();
  const activityId = textField(record, ACTIVITY_FIELDS.activityId) || record.id;

  return {
    id: activityId,
    leadId: textField(record, ACTIVITY_FIELDS.leadId) || snippet.from || activityId,
    type: "email",
    summary: snippet.subject || snippet.body || textField(record, ACTIVITY_FIELDS.snippet),
    occurredAt,
    metadata: {
      messageId: textField(record, ACTIVITY_FIELDS.messageId),
      threadId: textField(record, ACTIVITY_FIELDS.threadId),
      replyIntent: textField(record, ACTIVITY_FIELDS.replyIntent),
    },
    sourcePlugin: SOURCE_PLUGIN,
    sourceExternalId: record.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function mapActivityRecordToSentMessage(record: AirtableRecord): SentMessage {
  const snippet = parseSnippet(textField(record, ACTIVITY_FIELDS.snippet));
  const occurredAt = textField(record, ACTIVITY_FIELDS.occurredAt) || DEFAULT_TIMESTAMP;
  const timestamp = new Date().toISOString();
  const messageId = textField(record, ACTIVITY_FIELDS.messageId) || textField(record, ACTIVITY_FIELDS.activityId) || record.id;

  return {
    id: messageId,
    leadId: textField(record, ACTIVITY_FIELDS.leadId) || snippet.from || messageId,
    toEmail: snippet.from,
    subject: snippet.subject,
    body: snippet.body,
    status: "sent",
    sentAt: occurredAt,
    sourcePlugin: SOURCE_PLUGIN,
    sourceExternalId: record.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function parseSnippet(snippet: string): { from: string; subject: string; body: string } {
  const lines = snippet.split(/\r?\n/);

  return {
    from: extractSnippetValue(lines, "FROM:").toLowerCase(),
    subject: extractSnippetValue(lines, "SUBJECT:"),
    body: extractSnippetValue(lines, "BODY:"),
  };
}

function extractSnippetValue(lines: string[], prefix: "FROM:" | "SUBJECT:" | "BODY:"): string {
  const line = lines.find((candidate) => candidate.trimStart().startsWith(prefix));
  return line ? line.trimStart().slice(prefix.length).trim() : "";
}

function mapReplyIntent(value: string): ReplySentiment {
  const normalized = value.toLowerCase();

  if (normalized.includes("positive")) {
    return "positive";
  }
  if (normalized.includes("negative")) {
    return "negative";
  }
  if (normalized.includes("ooo") || normalized.includes("out of office")) {
    return "ooo";
  }
  if (normalized.includes("bounce")) {
    return "bounce";
  }

  return "neutral";
}

function asRecords(response: unknown): AirtableRecord[] {
  if (!response || typeof response !== "object" || !("records" in response) || !Array.isArray(response.records)) {
    return [];
  }

  return response.records
    .filter((record): record is AirtableRecord => Boolean(record) && typeof record === "object" && "id" in record)
    .map((record) => ({
      id: String(record.id),
      fields:
        "fields" in record && record.fields && typeof record.fields === "object"
          ? (record.fields as Record<string, unknown>)
          : {},
    }));
}

function textField(record: AirtableRecord, field: string): string {
  const value = record.fields[field];
  return value === null || value === undefined ? "" : String(value);
}

function escapeFormulaValue(value: string): string {
  return value.replaceAll("'", "\\'");
}
