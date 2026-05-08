import type { Lead, LeadActivity, Reply, SentMessage } from "../domain/types.js";
import type { SourcePlugin, SourceSyncBatch } from "./source-plugin.js";

const SAMPLE_TIMESTAMP = "2026-04-27T12:00:00.000Z";

const SAMPLE_LEADS: Lead[] = [
  {
    id: "sample-lead-1",
    email: "alina@example.com",
    name: "Alina Nowak",
    company: "Demo Co",
    status: "active",
    sourcePlugin: "sample",
    sourceExternalId: "sample-lead-1",
    createdAt: SAMPLE_TIMESTAMP,
    updatedAt: SAMPLE_TIMESTAMP,
  },
  {
    id: "sample-lead-2",
    email: "bogdan@example.com",
    name: "Bogdan Kowalski",
    company: "Example Labs",
    status: "active",
    sourcePlugin: "sample",
    sourceExternalId: "sample-lead-2",
    createdAt: SAMPLE_TIMESTAMP,
    updatedAt: SAMPLE_TIMESTAMP,
  },
];

const SAMPLE_REPLIES: Reply[] = [
  createSampleReply(
    "sample-positive-reply",
    "sample-lead-1",
    "alina@example.com",
    "positive",
    "Interested",
    "This looks useful. Can we talk next week?",
    "2026-04-27T11:00:00.000Z",
  ),
  createSampleReply(
    "sample-neutral-reply",
    "sample-lead-1",
    "alina@example.com",
    "neutral",
    "More details",
    "Please send the short overview first.",
    "2026-04-27T10:00:00.000Z",
  ),
  createSampleReply(
    "sample-negative-reply",
    "sample-lead-2",
    "bogdan@example.com",
    "negative",
    "Not a fit",
    "We are not looking for this right now.",
    "2026-04-27T09:00:00.000Z",
  ),
  createSampleReply(
    "sample-ooo-reply",
    "sample-lead-2",
    "bogdan@example.com",
    "ooo",
    "Out of office",
    "I am away until Monday.",
    "2026-04-27T08:00:00.000Z",
  ),
  createSampleReply(
    "sample-bounce-reply",
    "sample-lead-2",
    "bogdan@example.com",
    "bounce",
    "Delivery failed",
    "Mailbox unavailable.",
    "2026-04-27T07:00:00.000Z",
  ),
];

const SAMPLE_ACTIVITY: LeadActivity[] = [
  {
    id: "sample-activity-1",
    leadId: "sample-lead-1",
    type: "note",
    summary: "Requested a concise product overview.",
    occurredAt: "2026-04-27T10:30:00.000Z",
    metadata: { channel: "email" },
    sourcePlugin: "sample",
    sourceExternalId: "sample-activity-1",
    createdAt: SAMPLE_TIMESTAMP,
    updatedAt: SAMPLE_TIMESTAMP,
  },
];

const SAMPLE_SENT_MESSAGES: SentMessage[] = [
  {
    id: "sample-sent-1",
    leadId: "sample-lead-1",
    toEmail: "alina@example.com",
    subject: "Re: Interested",
    body: "Thanks for replying. Here are suggested next steps.",
    status: "sent",
    sentAt: "2026-04-27T10:45:00.000Z",
    sourcePlugin: "sample",
    sourceExternalId: "sample-sent-1",
    createdAt: SAMPLE_TIMESTAMP,
    updatedAt: SAMPLE_TIMESTAMP,
  },
];

export function createSamplePlugin(): SourcePlugin {
  return {
    id: "sample",
    label: "Sample source",
    capabilities: ["recentReplies", "leadLookup", "multiLeadLookup", "leadActivity", "sentMessages", "incrementalSync"],
    healthCheck: async () => ({ status: "ok" }),
    fetchRecentReplies: async ({ limit, since }) => copyReplies(filterSince(SAMPLE_REPLIES, "receivedAt", since).slice(0, limit)),
    fetchLeads: async ({ ids, emails, limit }) => copyLeads(filterLeads(ids, emails).slice(0, limit ?? SAMPLE_LEADS.length)),
    fetchLeadActivity: async ({ leadIds, emails, since, limit }) =>
      copyActivities(filterSince(filterActivity(leadIds, emails), "occurredAt", since).slice(0, limit ?? SAMPLE_ACTIVITY.length)),
    fetchSentMessages: async ({ leadIds, emails, since, limit }) =>
      copySentMessages(
        filterSince(filterSentMessages(leadIds, emails), "sentAt", since).slice(0, limit ?? SAMPLE_SENT_MESSAGES.length),
      ),
    syncSince: async ({ limit }): Promise<SourceSyncBatch> => ({
      leads: copyLeads(SAMPLE_LEADS).slice(0, limit ?? SAMPLE_LEADS.length),
      replies: copyReplies(SAMPLE_REPLIES).slice(0, limit ?? SAMPLE_REPLIES.length),
      activities: copyActivities(SAMPLE_ACTIVITY).slice(0, limit ?? SAMPLE_ACTIVITY.length),
      sentMessages: copySentMessages(SAMPLE_SENT_MESSAGES).slice(0, limit ?? SAMPLE_SENT_MESSAGES.length),
      nextCursor: "sample-cursor-1",
    }),
  };
}

function createSampleReply(
  id: string,
  leadId: string,
  email: string,
  sentiment: Reply["sentiment"],
  subject: string,
  body: string,
  receivedAt: string,
): Reply {
  return {
    id,
    leadId,
    email,
    subject,
    body,
    sentiment,
    receivedAt,
    sourcePlugin: "sample",
    sourceExternalId: id,
    createdAt: SAMPLE_TIMESTAMP,
    updatedAt: SAMPLE_TIMESTAMP,
  };
}

function filterLeads(ids: string[] | undefined, emails: string[] | undefined): Lead[] {
  const requestedIds = new Set(ids ?? []);
  const requestedEmails = new Set((emails ?? []).map((email) => email.toLowerCase()));

  if (requestedIds.size === 0 && requestedEmails.size === 0) {
    return SAMPLE_LEADS;
  }

  return SAMPLE_LEADS.filter((lead) => requestedIds.has(lead.id) || requestedEmails.has(lead.email.toLowerCase()));
}

function filterActivity(leadIds: string[] | undefined, emails: string[] | undefined): LeadActivity[] {
  const ids = leadIdsFor(leadIds, emails);
  return ids.size === 0 ? SAMPLE_ACTIVITY : SAMPLE_ACTIVITY.filter((activity) => ids.has(activity.leadId));
}

function filterSentMessages(leadIds: string[] | undefined, emails: string[] | undefined): SentMessage[] {
  const ids = leadIdsFor(leadIds, emails);
  return ids.size === 0 ? SAMPLE_SENT_MESSAGES : SAMPLE_SENT_MESSAGES.filter((message) => ids.has(message.leadId));
}

function leadIdsFor(leadIds: string[] | undefined, emails: string[] | undefined): Set<string> {
  const ids = new Set(leadIds ?? []);

  for (const lead of filterLeads(undefined, emails)) {
    ids.add(lead.id);
  }

  return ids;
}

function filterSince<T extends Record<K, string>, K extends keyof T>(items: T[], key: K, since: string | undefined): T[] {
  if (!since) {
    return items;
  }

  return items.filter((item) => item[key] >= since);
}

function copyLeads(leads: Lead[]): Lead[] {
  return leads.map((lead) => ({ ...lead }));
}

function copyReplies(replies: Reply[]): Reply[] {
  return replies.map((reply) => ({ ...reply }));
}

function copyActivities(activities: LeadActivity[]): LeadActivity[] {
  return activities.map((activity) => ({
    ...activity,
    metadata: activity.metadata ? { ...activity.metadata } : activity.metadata,
  }));
}

function copySentMessages(messages: SentMessage[]): SentMessage[] {
  return messages.map((message) => ({ ...message }));
}
