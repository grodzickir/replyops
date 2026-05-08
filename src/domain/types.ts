export type ReplySentiment = "positive" | "neutral" | "negative" | "ooo" | "bounce";

export interface SourceReference {
  sourcePlugin?: string | null;
  sourceExternalId?: string | null;
}

export interface Lead extends SourceReference {
  id: string;
  email: string;
  name?: string | null;
  company?: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface Reply extends SourceReference {
  id: string;
  leadId: string;
  email: string;
  subject: string;
  body: string;
  sentiment: ReplySentiment;
  receivedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadActivity extends SourceReference {
  id: string;
  leadId: string;
  type: string;
  summary: string;
  occurredAt: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface SentMessage extends SourceReference {
  id: string;
  leadId: string;
  toEmail: string;
  subject: string;
  body: string;
  status: string;
  sentAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Template {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface Setting {
  key: string;
  value: string;
  updatedAt: string;
}

export interface SourceConfigRecord {
  id: string;
  plugin: string;
  label: string;
  config: Record<string, string | number | boolean | null>;
  createdAt: string;
  updatedAt: string;
}

export interface SyncRun {
  id: string;
  source: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  message?: string | null;
}

export interface SyncCursor {
  source: string;
  cursor: string;
  updatedAt: string;
}
