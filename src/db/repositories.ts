import type {
  Lead,
  LeadActivity,
  Reply,
  SentMessage,
  Setting,
  SourceConfigRecord,
  SyncCursor,
  SyncRun,
  Template,
} from "../domain/types.js";
import type { ReplyOpsDatabase, SqlValue } from "./connection.js";

export interface StaleLeadCandidate {
  lead: Lead;
  lastSentAt: string;
  lastReplyAt: string | null;
}

export function upsertLead(db: ReplyOpsDatabase, lead: Lead): Lead {
  db.prepare(
    `INSERT INTO leads (
      id, email, name, company, status, source_plugin, source_external_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      name = excluded.name,
      company = excluded.company,
      status = excluded.status,
      source_plugin = excluded.source_plugin,
      source_external_id = excluded.source_external_id,
      updated_at = excluded.updated_at`,
  ).run(
    lead.id,
    lead.email,
    lead.name ?? null,
    lead.company ?? null,
    lead.status,
    lead.sourcePlugin ?? null,
    lead.sourceExternalId ?? null,
    lead.createdAt,
    lead.updatedAt,
  );

  return lead;
}

export function findLeadByEmail(db: ReplyOpsDatabase, email: string): Lead | null {
  const row = db.prepare("SELECT * FROM leads WHERE lower(email) = lower(?)").get(email);
  return row ? mapLead(row) : null;
}

export function findLeadsByIds(db: ReplyOpsDatabase, ids: string[]): Lead[] {
  if (ids.length === 0) {
    return [];
  }

  return db
    .prepare(`SELECT * FROM leads WHERE id IN (${placeholders(ids)}) ORDER BY email`)
    .all(...ids)
    .map(mapLead);
}

export function findLeadsByEmails(db: ReplyOpsDatabase, emails: string[]): Lead[] {
  if (emails.length === 0) {
    return [];
  }

  return db
    .prepare(`SELECT * FROM leads WHERE lower(email) IN (${placeholders(emails)}) ORDER BY email`)
    .all(...emails.map((email) => email.toLowerCase()))
    .map(mapLead);
}

export function findLeadsByExternalIds(db: ReplyOpsDatabase, sourcePlugin: string, externalIds: string[]): Lead[] {
  if (externalIds.length === 0) {
    return [];
  }

  return db
    .prepare(
      `SELECT * FROM leads
       WHERE source_plugin = ? AND source_external_id IN (${placeholders(externalIds)})
       ORDER BY email`,
    )
    .all(sourcePlugin, ...externalIds)
    .map(mapLead);
}

export function upsertReply(db: ReplyOpsDatabase, reply: Reply): Reply {
  db.prepare(
    `INSERT INTO replies (
      id, lead_id, email, subject, body, sentiment, received_at,
      source_plugin, source_external_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      lead_id = excluded.lead_id,
      email = excluded.email,
      subject = excluded.subject,
      body = excluded.body,
      sentiment = excluded.sentiment,
      received_at = excluded.received_at,
      source_plugin = excluded.source_plugin,
      source_external_id = excluded.source_external_id,
      updated_at = excluded.updated_at`,
  ).run(
    reply.id,
    reply.leadId,
    reply.email,
    reply.subject,
    reply.body,
    reply.sentiment,
    reply.receivedAt,
    reply.sourcePlugin ?? null,
    reply.sourceExternalId ?? null,
    reply.createdAt,
    reply.updatedAt,
  );

  return reply;
}

export function findReplyById(db: ReplyOpsDatabase, id: string): Reply | null {
  const row = db.prepare("SELECT * FROM replies WHERE id = ?").get(id);
  return row ? mapReply(row) : null;
}

export function listRecentReplies(db: ReplyOpsDatabase, limit: number): Reply[] {
  return db
    .prepare("SELECT * FROM replies ORDER BY received_at DESC, id ASC LIMIT ?")
    .all(limit)
    .map(mapReply);
}

export function listRepliesForLeadIds(db: ReplyOpsDatabase, leadIds: string[]): Reply[] {
  if (leadIds.length === 0) {
    return [];
  }

  return db
    .prepare(`SELECT * FROM replies WHERE lead_id IN (${placeholders(leadIds)}) ORDER BY received_at DESC, id ASC`)
    .all(...leadIds)
    .map(mapReply);
}

export function upsertLeadActivity(db: ReplyOpsDatabase, activity: LeadActivity): LeadActivity {
  db.prepare(
    `INSERT INTO lead_activities (
      id, lead_id, type, summary, occurred_at, metadata_json,
      source_plugin, source_external_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      lead_id = excluded.lead_id,
      type = excluded.type,
      summary = excluded.summary,
      occurred_at = excluded.occurred_at,
      metadata_json = excluded.metadata_json,
      source_plugin = excluded.source_plugin,
      source_external_id = excluded.source_external_id,
      updated_at = excluded.updated_at`,
  ).run(
    activity.id,
    activity.leadId,
    activity.type,
    activity.summary,
    activity.occurredAt,
    activity.metadata ? JSON.stringify(activity.metadata) : null,
    activity.sourcePlugin ?? null,
    activity.sourceExternalId ?? null,
    activity.createdAt,
    activity.updatedAt,
  );

  return activity;
}

export function listActivityForLeadIds(db: ReplyOpsDatabase, leadIds: string[]): LeadActivity[] {
  if (leadIds.length === 0) {
    return [];
  }

  return db
    .prepare(
      `SELECT * FROM lead_activities
       WHERE lead_id IN (${placeholders(leadIds)})
       ORDER BY occurred_at DESC, id ASC`,
    )
    .all(...leadIds)
    .map(mapLeadActivity);
}

export function upsertSentMessage(db: ReplyOpsDatabase, message: SentMessage): SentMessage {
  db.prepare(
    `INSERT INTO sent_messages (
      id, lead_id, to_email, subject, body, status, sent_at,
      source_plugin, source_external_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      lead_id = excluded.lead_id,
      to_email = excluded.to_email,
      subject = excluded.subject,
      body = excluded.body,
      status = excluded.status,
      sent_at = excluded.sent_at,
      source_plugin = excluded.source_plugin,
      source_external_id = excluded.source_external_id,
      updated_at = excluded.updated_at`,
  ).run(
    message.id,
    message.leadId,
    message.toEmail,
    message.subject,
    message.body,
    message.status,
    message.sentAt,
    message.sourcePlugin ?? null,
    message.sourceExternalId ?? null,
    message.createdAt,
    message.updatedAt,
  );

  return message;
}

export function listSentMessagesForLeadIds(db: ReplyOpsDatabase, leadIds: string[]): SentMessage[] {
  if (leadIds.length === 0) {
    return [];
  }

  return db
    .prepare(
      `SELECT * FROM sent_messages
       WHERE lead_id IN (${placeholders(leadIds)})
       ORDER BY sent_at DESC, id ASC`,
    )
    .all(...leadIds)
    .map(mapSentMessage);
}

export function listFreshLeads(db: ReplyOpsDatabase, limit: number): Lead[] {
  return db
    .prepare(
      `SELECT leads.*
       FROM leads
       LEFT JOIN sent_messages ON sent_messages.lead_id = leads.id
       LEFT JOIN replies ON replies.lead_id = leads.id
       WHERE leads.status IN ('active', 'fresh', 'new')
         AND sent_messages.id IS NULL
         AND replies.id IS NULL
       GROUP BY leads.id
       ORDER BY leads.created_at ASC, leads.email ASC
       LIMIT ?`,
    )
    .all(normalizePositiveLimit(limit))
    .map(mapLead);
}

export function listStaleLeadCandidates(db: ReplyOpsDatabase, cutoffIso: string): StaleLeadCandidate[] {
  return db
    .prepare(
      `SELECT
        leads.*,
        MAX(sent_messages.sent_at) AS last_sent_at,
        MAX(replies.received_at) AS last_reply_at
       FROM leads
       JOIN sent_messages ON sent_messages.lead_id = leads.id
       LEFT JOIN replies ON replies.lead_id = leads.id
       GROUP BY leads.id
       HAVING last_sent_at <= ? AND (last_reply_at IS NULL OR last_reply_at < last_sent_at)
       ORDER BY last_sent_at ASC, leads.email ASC`,
    )
    .all(cutoffIso)
    .map((row) => ({
      lead: mapLead(row),
      lastSentAt: text(row.last_sent_at),
      lastReplyAt: nullableText(row.last_reply_at),
    }));
}

export function upsertTemplate(db: ReplyOpsDatabase, template: Template): Template {
  db.prepare(
    `INSERT INTO templates (id, name, category, subject, body, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      subject = excluded.subject,
      body = excluded.body,
      updated_at = excluded.updated_at`,
  ).run(template.id, template.name, template.category, template.subject, template.body, template.createdAt, template.updatedAt);

  return template;
}

export function findTemplateByCategory(db: ReplyOpsDatabase, category: string): Template | null {
  const row = db
    .prepare("SELECT * FROM templates WHERE category = ? ORDER BY updated_at DESC, id ASC LIMIT 1")
    .get(category);
  return row ? mapTemplate(row) : null;
}

export function listTemplates(db: ReplyOpsDatabase): Template[] {
  return db
    .prepare(
      `SELECT * FROM templates
       ORDER BY CASE category
        WHEN 'first_contact' THEN 1
        WHEN 'followup_interested' THEN 2
        WHEN 'thanks_negative' THEN 3
        WHEN 'positive' THEN 4
        WHEN 'neutral' THEN 5
        WHEN 'negative' THEN 6
        WHEN 'ooo' THEN 7
        WHEN 'bounce' THEN 8
        WHEN 'stale_follow_up' THEN 9
        ELSE 99
       END, category ASC, id ASC`,
    )
    .all()
    .map(mapTemplate);
}

export function setSetting(db: ReplyOpsDatabase, setting: Setting): Setting {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(setting.key, setting.value, setting.updatedAt);

  return setting;
}

export function getSetting(db: ReplyOpsDatabase, key: string): Setting | null {
  const row = db.prepare("SELECT * FROM settings WHERE key = ?").get(key);
  return row ? mapSetting(row) : null;
}

export function listRecentSentMessages(db: ReplyOpsDatabase, limit: number): SentMessage[] {
  return db
    .prepare("SELECT * FROM sent_messages ORDER BY sent_at DESC, id ASC LIMIT ?")
    .all(normalizePositiveLimit(limit))
    .map(mapSentMessage);
}

export function saveSourceConfig(db: ReplyOpsDatabase, sourceConfig: SourceConfigRecord): SourceConfigRecord {
  db.prepare(
    `INSERT INTO source_configs (id, plugin, label, config_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      plugin = excluded.plugin,
      label = excluded.label,
      config_json = excluded.config_json,
      updated_at = excluded.updated_at`,
  ).run(
    sourceConfig.id,
    sourceConfig.plugin,
    sourceConfig.label,
    JSON.stringify(sourceConfig.config),
    sourceConfig.createdAt,
    sourceConfig.updatedAt,
  );

  return sourceConfig;
}

export function recordSyncRun(db: ReplyOpsDatabase, syncRun: SyncRun): SyncRun {
  db.prepare(
    `INSERT INTO sync_runs (id, source, status, started_at, completed_at, message)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      source = excluded.source,
      status = excluded.status,
      started_at = excluded.started_at,
      completed_at = excluded.completed_at,
      message = excluded.message`,
  ).run(
    syncRun.id,
    syncRun.source,
    syncRun.status,
    syncRun.startedAt,
    syncRun.completedAt ?? null,
    syncRun.message ?? null,
  );

  return syncRun;
}

export function getSyncCursor(db: ReplyOpsDatabase, source: string): SyncCursor | null {
  const row = db.prepare("SELECT * FROM sync_cursors WHERE source = ?").get(source);
  return row ? mapSyncCursor(row) : null;
}

export function setSyncCursor(db: ReplyOpsDatabase, cursor: SyncCursor): SyncCursor {
  db.prepare(
    `INSERT INTO sync_cursors (source, cursor, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(source) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
  ).run(cursor.source, cursor.cursor, cursor.updatedAt);

  return cursor;
}

function placeholders(values: SqlValue[]): string {
  return values.map(() => "?").join(", ");
}

function mapLead(row: Record<string, unknown>): Lead {
  return {
    id: text(row.id),
    email: text(row.email),
    name: nullableText(row.name),
    company: nullableText(row.company),
    status: text(row.status),
    sourcePlugin: nullableText(row.source_plugin),
    sourceExternalId: nullableText(row.source_external_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function mapReply(row: Record<string, unknown>): Reply {
  return {
    id: text(row.id),
    leadId: text(row.lead_id),
    email: text(row.email),
    subject: text(row.subject),
    body: text(row.body),
    sentiment: text(row.sentiment) as Reply["sentiment"],
    receivedAt: text(row.received_at),
    sourcePlugin: nullableText(row.source_plugin),
    sourceExternalId: nullableText(row.source_external_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function mapLeadActivity(row: Record<string, unknown>): LeadActivity {
  const metadataJson = nullableText(row.metadata_json);

  return {
    id: text(row.id),
    leadId: text(row.lead_id),
    type: text(row.type),
    summary: text(row.summary),
    occurredAt: text(row.occurred_at),
    metadata: metadataJson ? (JSON.parse(metadataJson) as Record<string, unknown>) : null,
    sourcePlugin: nullableText(row.source_plugin),
    sourceExternalId: nullableText(row.source_external_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function mapSentMessage(row: Record<string, unknown>): SentMessage {
  return {
    id: text(row.id),
    leadId: text(row.lead_id),
    toEmail: text(row.to_email),
    subject: text(row.subject),
    body: text(row.body),
    status: text(row.status),
    sentAt: text(row.sent_at),
    sourcePlugin: nullableText(row.source_plugin),
    sourceExternalId: nullableText(row.source_external_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function mapTemplate(row: Record<string, unknown>): Template {
  return {
    id: text(row.id),
    name: text(row.name),
    category: text(row.category),
    subject: text(row.subject),
    body: text(row.body),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function mapSetting(row: Record<string, unknown>): Setting {
  return {
    key: text(row.key),
    value: text(row.value),
    updatedAt: text(row.updated_at),
  };
}

function mapSyncCursor(row: Record<string, unknown>): SyncCursor {
  return {
    source: text(row.source),
    cursor: text(row.cursor),
    updatedAt: text(row.updated_at),
  };
}

function text(value: unknown): string {
  return String(value);
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function normalizePositiveLimit(limit: number): number {
  return Number.isInteger(limit) && limit > 0 ? limit : 20;
}
