import type { Lead, LeadActivity, Reply, SentMessage } from "../domain/types.js";
import type {
  LeadActivityQuery,
  LeadQuery,
  RecentRepliesQuery,
  SentMessagesQuery,
  SyncCursorQuery,
} from "../sync/query-intents.js";

export const SOURCE_CAPABILITIES = [
  "recentReplies",
  "leadLookup",
  "multiLeadLookup",
  "leadActivity",
  "sentMessages",
  "incrementalSync",
  "writeBack",
  "localPrimary",
] as const;

export type SourceCapability = (typeof SOURCE_CAPABILITIES)[number];

export interface SourcePluginHealth {
  status: "ok" | "needs_configuration" | "error";
  message?: string;
}

export interface SourceSyncBatch {
  leads: Lead[];
  replies: Reply[];
  activities: LeadActivity[];
  sentMessages: SentMessage[];
  nextCursor?: string | null;
}

export interface SourceWriteCommand {
  type: string;
  targetId: string;
  payload: Record<string, unknown>;
}

export interface SourceWriteResult {
  ok: boolean;
  message?: string;
}

export interface SourcePlugin {
  id: string;
  label: string;
  capabilities: SourceCapability[];
  healthCheck(): Promise<SourcePluginHealth>;
  fetchRecentReplies?(query: RecentRepliesQuery): Promise<Reply[]>;
  fetchLeads?(query: LeadQuery): Promise<Lead[]>;
  fetchLeadActivity?(query: LeadActivityQuery): Promise<LeadActivity[]>;
  fetchSentMessages?(query: SentMessagesQuery): Promise<SentMessage[]>;
  syncSince?(query: SyncCursorQuery): Promise<SourceSyncBatch>;
  writeBack?(command: SourceWriteCommand): Promise<SourceWriteResult>;
}

export class UnsupportedSourceCapabilityError extends Error {
  readonly code = "unsupported_capability";

  constructor(
    readonly pluginId: string,
    readonly capability: SourceCapability,
  ) {
    super(`Source plugin "${pluginId}" does not support capability "${capability}".`);
    this.name = "UnsupportedSourceCapabilityError";
  }
}

export function requireCapability(plugin: SourcePlugin, capability: SourceCapability): void {
  if (!plugin.capabilities.includes(capability)) {
    throw new UnsupportedSourceCapabilityError(plugin.id, capability);
  }
}
