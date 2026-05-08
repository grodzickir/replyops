import type { ReplyOpsDatabase } from "../db/connection.js";
import {
  getSyncCursor,
  recordSyncRun,
  setSyncCursor,
  upsertLead,
  upsertLeadActivity,
  upsertReply,
  upsertSentMessage,
} from "../db/repositories.js";
import type { Lead, LeadActivity, Reply, SentMessage, SyncRun } from "../domain/types.js";
import { requireCapability, type SourcePlugin, type SourceSyncBatch } from "../plugins/source-plugin.js";

export type SyncIntent =
  | { type: "recent"; limit: number; since?: string }
  | { type: "lead"; leadId?: string; email?: string }
  | { type: "leads"; leadIds?: string[]; emails?: string[] }
  | { type: "activity"; leadIds?: string[]; emails?: string[]; since?: string; limit?: number }
  | { type: "since"; cursor?: string; since?: string; limit?: number };

export interface SyncSourceOptions {
  db: ReplyOpsDatabase;
  plugin: SourcePlugin;
  intent: SyncIntent;
  now?: () => string;
}

export interface SyncSourceResult {
  source: string;
  intent: SyncIntent["type"];
  syncRunId: string;
  counts: {
    leads: number;
    replies: number;
    activities: number;
    sentMessages: number;
  };
  nextCursor?: string | null;
}

interface SyncAccumulator {
  leads: Lead[];
  replies: Reply[];
  activities: SourceSyncBatch["activities"];
  sentMessages: SourceSyncBatch["sentMessages"];
  nextCursor?: string | null;
}

export async function syncSource({ db, plugin, intent, now = () => new Date().toISOString() }: SyncSourceOptions): Promise<SyncSourceResult> {
  const startedAt = now();
  const syncRunId = `${plugin.id}-${intent.type}-${Date.parse(startedAt) || Date.now()}`;

  try {
    const data = await fetchSyncData(plugin, intent);
    const persisted = persistSyncData(db, plugin.id, data, now);
    const completedAt = now();

    if (data.nextCursor) {
      setSyncCursor(db, {
        source: plugin.id,
        cursor: data.nextCursor,
        updatedAt: completedAt,
      });
    }

    recordSyncRun(db, {
      id: syncRunId,
      source: plugin.id,
      status: "success",
      startedAt,
      completedAt,
      message: `Synced ${intent.type}`,
    });

    return {
      source: plugin.id,
      intent: intent.type,
      syncRunId,
      counts: persisted,
      nextCursor: data.nextCursor,
    };
  } catch (error) {
    recordSyncRun(db, {
      id: syncRunId,
      source: plugin.id,
      status: "failed",
      startedAt,
      completedAt: now(),
      message: error instanceof Error ? error.message : "Unknown sync failure",
    });
    throw error;
  }
}

async function fetchSyncData(plugin: SourcePlugin, intent: SyncIntent): Promise<SyncAccumulator> {
  switch (intent.type) {
    case "recent": {
      requireCapability(plugin, "recentReplies");
      const replies = await plugin.fetchRecentReplies!({ limit: intent.limit, since: intent.since });
      const leads = await fetchLeadsForReplies(plugin, replies);
      return { leads, replies, activities: [], sentMessages: [] };
    }
    case "lead": {
      requireCapability(plugin, "leadLookup");
      const leadIds = intent.leadId ? [intent.leadId] : [];
      const emails = intent.email ? [intent.email] : [];
      const leads = await plugin.fetchLeads!({ ids: leadIds, emails, limit: 1 });
      const related = await fetchRelatedLeadData(plugin, leads.map((lead) => lead.id), emails);
      return { leads, ...related };
    }
    case "leads": {
      requireCapability(plugin, "multiLeadLookup");
      const leads = await plugin.fetchLeads!({ ids: intent.leadIds, emails: intent.emails });
      const related = await fetchRelatedLeadData(plugin, leads.map((lead) => lead.id), intent.emails);
      return { leads, ...related };
    }
    case "activity": {
      requireCapability(plugin, "leadActivity");
      const leads = await fetchOptionalLeads(plugin, intent.leadIds, intent.emails);
      const activities = await plugin.fetchLeadActivity!({
        leadIds: intent.leadIds,
        emails: intent.emails,
        since: intent.since,
        limit: intent.limit,
      });
      const sentMessages = plugin.capabilities.includes("sentMessages") && plugin.fetchSentMessages
        ? await plugin.fetchSentMessages({
            leadIds: intent.leadIds,
            emails: intent.emails,
            since: intent.since,
            limit: intent.limit,
          })
        : [];

      return { leads, replies: [], activities, sentMessages };
    }
    case "since": {
      requireCapability(plugin, "incrementalSync");
      const batch = await plugin.syncSince!({
        cursor: intent.cursor,
        since: intent.since,
        limit: intent.limit,
      });

      return {
        leads: batch.leads,
        replies: batch.replies,
        activities: batch.activities,
        sentMessages: batch.sentMessages,
        nextCursor: batch.nextCursor,
      };
    }
    default:
      return assertNever(intent);
  }
}

async function fetchLeadsForReplies(plugin: SourcePlugin, replies: Reply[]): Promise<Lead[]> {
  if (!plugin.fetchLeads || !plugin.capabilities.includes("leadLookup")) {
    return [];
  }

  return plugin.fetchLeads({
    ids: unique(replies.map((reply) => reply.leadId).filter(Boolean)),
    emails: unique(replies.map((reply) => reply.email).filter(Boolean)),
  });
}

async function fetchRelatedLeadData(
  plugin: SourcePlugin,
  leadIds: string[],
  emails: string[] | undefined,
): Promise<Omit<SyncAccumulator, "leads" | "nextCursor">> {
  const activities = plugin.capabilities.includes("leadActivity") && plugin.fetchLeadActivity
    ? await plugin.fetchLeadActivity({ leadIds, emails })
    : [];
  const sentMessages = plugin.capabilities.includes("sentMessages") && plugin.fetchSentMessages
    ? await plugin.fetchSentMessages({ leadIds, emails })
    : [];

  return { replies: [], activities, sentMessages };
}

async function fetchOptionalLeads(plugin: SourcePlugin, leadIds: string[] | undefined, emails: string[] | undefined): Promise<Lead[]> {
  if (!plugin.fetchLeads || !plugin.capabilities.includes("leadLookup")) {
    return [];
  }

  return plugin.fetchLeads({ ids: leadIds, emails });
}

function persistSyncData(
  db: ReplyOpsDatabase,
  source: string,
  data: SyncAccumulator,
  now: () => string,
): SyncSourceResult["counts"] {
  const normalized = normalizeLeadReferences(data, source, now);

  for (const lead of normalized.leads) {
    upsertLead(db, lead);
  }
  for (const reply of normalized.replies) {
    upsertReply(db, reply);
  }
  for (const activity of normalized.activities) {
    upsertLeadActivity(db, activity);
  }
  for (const message of normalized.sentMessages) {
    upsertSentMessage(db, message);
  }

  return {
    leads: normalized.leads.length,
    replies: normalized.replies.length,
    activities: normalized.activities.length,
    sentMessages: normalized.sentMessages.length,
  };
}

function fallbackLeadFromReply(reply: Reply, source: string, now: () => string): Lead {
  const timestamp = now();

  return {
    id: reply.leadId,
    email: reply.email || `${reply.leadId}@replyops.local`,
    name: null,
    company: null,
    status: "replied",
    sourcePlugin: source,
    sourceExternalId: reply.leadId,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function normalizeLeadReferences(data: SyncAccumulator, source: string, now: () => string): SyncAccumulator {
  const fallback = data.replies.map((reply) => fallbackLeadFromReply(reply, source, now));
  const { leads, leadIdByEmail, leadIdByOriginalId } = mergeLeads(data.leads, fallback);

  return {
    leads,
    replies: data.replies.map((reply) => ({
      ...reply,
      leadId: resolveCanonicalLeadId(reply.leadId, reply.email, leadIdByEmail, leadIdByOriginalId),
    })),
    activities: data.activities.map((activity) => ({
      ...activity,
      leadId: resolveCanonicalLeadId(activity.leadId, undefined, leadIdByEmail, leadIdByOriginalId),
    })),
    sentMessages: data.sentMessages.map((message) => ({
      ...message,
      leadId: resolveCanonicalLeadId(message.leadId, message.toEmail, leadIdByEmail, leadIdByOriginalId),
    })),
    nextCursor: data.nextCursor,
  };
}

function mergeLeads(
  primary: Lead[],
  fallback: Lead[],
): {
  leads: Lead[];
  leadIdByEmail: Map<string, string>;
  leadIdByOriginalId: Map<string, string>;
} {
  const byEmail = new Map<string, Lead>();
  const byId = new Map<string, Lead>();
  const leadIdByOriginalId = new Map<string, string>();

  for (const lead of [...primary, ...fallback]) {
    const emailKey = normalizeEmail(lead.email);
    const existing = emailKey ? byEmail.get(emailKey) : byId.get(lead.id);
    const canonical = existing ?? lead;

    if (!existing) {
      byId.set(canonical.id, canonical);
      if (emailKey) {
        byEmail.set(emailKey, canonical);
      }
    }

    leadIdByOriginalId.set(lead.id, canonical.id);
  }

  const leadIdByEmail = new Map<string, string>();
  for (const [email, lead] of byEmail) {
    leadIdByEmail.set(email, lead.id);
  }

  return {
    leads: [...byId.values()],
    leadIdByEmail,
    leadIdByOriginalId,
  };
}

function resolveCanonicalLeadId(
  leadId: string,
  email: string | undefined,
  leadIdByEmail: Map<string, string>,
  leadIdByOriginalId: Map<string, string>,
): string {
  const emailKey = normalizeEmail(email);
  if (emailKey && leadIdByEmail.has(emailKey)) {
    return leadIdByEmail.get(emailKey)!;
  }

  return leadIdByOriginalId.get(leadId) ?? leadId;
}

function normalizeEmail(email: string | null | undefined): string {
  return email?.trim().toLowerCase() ?? "";
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function assertNever(value: never): never {
  throw new Error(`Unsupported sync intent: ${JSON.stringify(value)}`);
}

export function syncCursorIntent(db: ReplyOpsDatabase, source: string, limit?: number): SyncIntent {
  return {
    type: "since",
    cursor: getSyncCursor(db, source)?.cursor,
    limit,
  };
}
