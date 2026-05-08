import type { ReplyOpsDatabase } from "../db/connection.js";
import {
  findLeadsByEmails,
  findLeadsByIds,
  listActivityForLeadIds,
  listRecentReplies,
  listSentMessagesForLeadIds,
} from "../db/repositories.js";
import type { Lead, LeadActivity, Reply, SentMessage } from "../domain/types.js";
import type { SourcePlugin } from "./source-plugin.js";

export interface LocalPluginOptions {
  db: ReplyOpsDatabase;
}

export function createLocalPlugin({ db }: LocalPluginOptions): SourcePlugin {
  return {
    id: "local-primary",
    label: "Local primary",
    capabilities: ["recentReplies", "leadLookup", "multiLeadLookup", "leadActivity", "sentMessages", "localPrimary"],
    healthCheck: async () => ({ status: "ok" }),
    fetchRecentReplies: async ({ limit, since }) => filterSince(listRecentReplies(db, limit), "receivedAt", since),
    fetchLeads: async ({ ids, emails, limit }) => findLocalLeads(db, ids, emails).slice(0, limit ?? undefined),
    fetchLeadActivity: async ({ leadIds, emails, since, limit }) =>
      filterSince(listActivityForLeadIds(db, resolveLeadIds(db, leadIds, emails)), "occurredAt", since).slice(
        0,
        limit ?? undefined,
      ),
    fetchSentMessages: async ({ leadIds, emails, since, limit }) =>
      filterSince(listSentMessagesForLeadIds(db, resolveLeadIds(db, leadIds, emails)), "sentAt", since).slice(
        0,
        limit ?? undefined,
      ),
  };
}

function findLocalLeads(db: ReplyOpsDatabase, ids: string[] | undefined, emails: string[] | undefined): Lead[] {
  return uniqueLeads([...findLeadsByIds(db, ids ?? []), ...findLeadsByEmails(db, emails ?? [])]);
}

function resolveLeadIds(db: ReplyOpsDatabase, leadIds: string[] | undefined, emails: string[] | undefined): string[] {
  return [...new Set([...(leadIds ?? []), ...findLeadsByEmails(db, emails ?? []).map((lead) => lead.id)])];
}

function uniqueLeads(leads: Lead[]): Lead[] {
  const seen = new Set<string>();
  const result: Lead[] = [];

  for (const lead of leads) {
    if (!seen.has(lead.id)) {
      seen.add(lead.id);
      result.push(lead);
    }
  }

  return result;
}

function filterSince<T extends LeadActivity | Reply | SentMessage>(items: T[], key: keyof T, since: string | undefined): T[] {
  if (!since) {
    return items;
  }

  return items.filter((item) => String(item[key]) >= since);
}
