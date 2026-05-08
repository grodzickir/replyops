import {
  findTemplateByCategory,
  getSetting,
  listStaleLeadCandidates,
} from "../db/repositories.js";
import type { ReplyOpsDatabase } from "../db/connection.js";
import type { Lead } from "../domain/types.js";
import { draftForStaleLead, type DraftSuggestion } from "./draft-service.js";

export interface StaleLeadReviewItem {
  lead: Lead;
  lastSentAt: string;
  daysSinceLastSent: number;
  draft: DraftSuggestion;
}

export interface BuildStaleLeadQueueOptions {
  db: ReplyOpsDatabase;
  now?: string | Date;
  staleDays?: number | null;
}

const DEFAULT_STALE_LEAD_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export function buildStaleLeadQueue(options: BuildStaleLeadQueueOptions): StaleLeadReviewItem[] {
  const staleDays = resolveStaleLeadDays(options.db, options.staleDays);
  const now = normalizeDate(options.now);
  const cutoffIso = new Date(now.getTime() - staleDays * DAY_MS).toISOString();
  const template = findTemplateByCategory(options.db, "stale_follow_up");

  return listStaleLeadCandidates(options.db, cutoffIso).map((candidate) => ({
    lead: candidate.lead,
    lastSentAt: candidate.lastSentAt,
    daysSinceLastSent: daysBetween(candidate.lastSentAt, now),
    draft: draftForStaleLead({
      lead: candidate.lead,
      lastSentAt: candidate.lastSentAt,
      template,
    }),
  }));
}

export function resolveStaleLeadDays(db: ReplyOpsDatabase, override?: number | null): number {
  if (isPositiveInteger(override)) {
    return override;
  }

  const settingValue = getSetting(db, "staleLeadDays")?.value;
  const parsedSetting = settingValue ? Number(settingValue) : NaN;

  return isPositiveInteger(parsedSetting) ? parsedSetting : DEFAULT_STALE_LEAD_DAYS;
}

function normalizeDate(value: string | Date | undefined): Date {
  if (value instanceof Date) {
    return value;
  }

  return value ? new Date(value) : new Date();
}

function daysBetween(startIso: string, end: Date): number {
  return Math.floor((end.getTime() - new Date(startIso).getTime()) / DAY_MS);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}
