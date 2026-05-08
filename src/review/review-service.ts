import {
  findLeadsByIds,
  findTemplateByCategory,
  listRecentReplies,
} from "../db/repositories.js";
import type { ReplyOpsDatabase } from "../db/connection.js";
import type { Lead, Reply } from "../domain/types.js";
import { draftForReply, type DraftSuggestion } from "./draft-service.js";

export interface ReviewItem {
  reply: Reply;
  lead: Lead | null;
  classificationLabel: string;
  nextStep: string;
  draft: DraftSuggestion;
}

export interface BuildReviewQueueOptions {
  db: ReplyOpsDatabase;
  limit?: number | null;
}

const CLASSIFICATION_LABELS: Record<Reply["sentiment"], string> = {
  positive: "Pozytywna",
  neutral: "Neutralna",
  negative: "Negatywna",
  ooo: "Poza biurem",
  bounce: "Niedostarczona",
};

const NEXT_STEPS: Record<Reply["sentiment"], string> = {
  positive: "Umów rozmowę",
  neutral: "Wyślij krótkie doprecyzowanie",
  negative: "Zamknij wątek",
  ooo: "Zaplanuj późniejszy follow-up",
  bounce: "Zweryfikuj kontakt",
};

export function buildReviewQueue(options: BuildReviewQueueOptions): ReviewItem[] {
  const limit = normalizeLimit(options.limit);
  const replies = listRecentReplies(options.db, limit);
  const leadIds = unique(replies.map((reply) => reply.leadId));
  const leadsById = new Map(findLeadsByIds(options.db, leadIds).map((lead) => [lead.id, lead]));

  return replies.map((reply) => {
    const lead = leadsById.get(reply.leadId) ?? null;
    const template = findTemplateByCategory(options.db, reply.sentiment);

    return {
      reply,
      lead,
      classificationLabel: classificationLabelForSentiment(reply.sentiment),
      nextStep: nextStepForSentiment(reply.sentiment),
      draft: draftForReply({ reply, lead, template }),
    };
  });
}

export function classificationLabelForSentiment(sentiment: Reply["sentiment"]): string {
  return CLASSIFICATION_LABELS[sentiment];
}

export function nextStepForSentiment(sentiment: Reply["sentiment"]): string {
  return NEXT_STEPS[sentiment];
}

function normalizeLimit(limit: number | null | undefined): number {
  return Number.isInteger(limit) && Number(limit) > 0 ? Number(limit) : 20;
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}
