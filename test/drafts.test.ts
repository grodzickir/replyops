import { describe, expect, it } from "vitest";

import type { Lead, Reply } from "../src/domain/types.js";
import { draftForReply, draftForStaleLead } from "../src/review/draft-service.js";

describe("reply draft generation", () => {
  it.each([
    ["positive", "spotkanie", "Umówmy krótką rozmowę"],
    ["neutral", "szczegóły", "Podeślę krótkie podsumowanie"],
    ["negative", "Dziękuję za odpowiedź", "Nie będę wracać z kolejnymi wiadomościami"],
    ["ooo", "wrócę do kontaktu", "odezwę się ponownie"],
    ["bounce", "adres", "Czy możesz wskazać właściwy kontakt"],
  ] satisfies Array<[Reply["sentiment"], string, string]>)(
    "returns an editable deterministic %s draft",
    (sentiment, expectedSubject, expectedBody) => {
      const draft = draftForReply({
        reply: createReply(sentiment),
        lead: createLead(),
      });

      expect(draft.editable).toBe(true);
      expect(draft.kind).toBe("reply");
      expect(draft.source).toBe("built_in");
      expect(draft.subject).toContain(expectedSubject);
      expect(draft.body).toContain(expectedBody);
    },
  );

  it("returns an editable stale follow-up draft with deterministic Polish product copy", () => {
    const draft = draftForStaleLead({
      lead: createLead(),
      lastSentAt: "2026-04-20T12:00:00.000Z",
    });

    expect(draft.editable).toBe(true);
    expect(draft.kind).toBe("stale_follow_up");
    expect(draft.source).toBe("built_in");
    expect(draft.subject).toContain("Przypomnienie");
    expect(draft.body).toContain("wracam do wiadomości");
  });
});

function createLead(): Lead {
  return {
    id: "lead-1",
    email: "alina@example.com",
    name: "Alina Nowak",
    company: "Demo Co",
    status: "active",
    createdAt: "2026-04-27T12:00:00.000Z",
    updatedAt: "2026-04-27T12:00:00.000Z",
  };
}

function createReply(sentiment: Reply["sentiment"]): Reply {
  return {
    id: `reply-${sentiment}`,
    leadId: "lead-1",
    email: "alina@example.com",
    subject: "Interested",
    body: "This looks useful. Can we talk next week?",
    sentiment,
    receivedAt: "2026-04-27T12:00:00.000Z",
    createdAt: "2026-04-27T12:00:00.000Z",
    updatedAt: "2026-04-27T12:00:00.000Z",
  };
}
