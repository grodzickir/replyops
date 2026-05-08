export interface RecentRepliesQuery {
  limit: number;
  since?: string;
}

export interface LeadQuery {
  ids?: string[];
  emails?: string[];
  limit?: number;
}

export interface LeadActivityQuery {
  leadIds?: string[];
  emails?: string[];
  since?: string;
  limit?: number;
}

export interface SentMessagesQuery {
  leadIds?: string[];
  emails?: string[];
  since?: string;
  limit?: number;
}

export interface SyncCursorQuery {
  cursor?: string;
  since?: string;
  limit?: number;
}
