import type { Lead, Reply, Template } from "../domain/types.js";

export interface DraftSuggestion {
  subject: string;
  body: string;
  kind: "reply" | "stale_follow_up";
  source: "template" | "built_in";
  editable: true;
}

export interface DraftForReplyOptions {
  reply: Reply;
  lead?: Lead | null;
  template?: Template | null;
}

export interface DraftForStaleLeadOptions {
  lead: Lead;
  lastSentAt: string;
  template?: Template | null;
}

type BuiltInDraft = Pick<DraftSuggestion, "subject" | "body">;

const REPLY_DEFAULTS: Record<Reply["sentiment"], (reply: Reply, lead: Lead | null) => BuiltInDraft> = {
  positive: (reply) => ({
    subject: `Re: ${reply.subject} - spotkanie`,
    body:
      "Dziękuję za odpowiedź. Chętnie umówię krótką rozmowę i pokażę konkretny kolejny krok.\n\nUmówmy krótką rozmowę w dogodnym terminie.",
  }),
  neutral: (reply) => ({
    subject: `Re: ${reply.subject} - szczegóły`,
    body:
      "Dziękuję za odpowiedź. Poniżej przesyłam krótkie podsumowanie i proponowany kolejny krok.\n\nPodeślę krótkie podsumowanie i doprecyzuję najważniejsze szczegóły.",
  }),
  negative: (reply) => ({
    subject: `Re: ${reply.subject} - Dziękuję za odpowiedź`,
    body:
      "Dziękuję za informację. Zamykam temat po swojej stronie i nie będę kontynuować wątku.\n\nDziękuję za odpowiedź. Nie będę wracać z kolejnymi wiadomościami.",
  }),
  ooo: (reply) => ({
    subject: `Re: ${reply.subject} - wrócę do kontaktu`,
    body:
      "Dziękuję za informację. Odezwę się ponownie po Twoim powrocie.\n\nZapisuję, że wrócę do kontaktu później i odezwę się ponownie.",
  }),
  bounce: () => ({
    subject: "Aktualizacja kontaktu - adres",
    body:
      "Ta wiadomość wygląda na niedostarczoną. Przed kolejną próbą warto zweryfikować właściwy kontakt.\n\nCzy możesz wskazać właściwy kontakt albo aktualny adres?",
  }),
};

export function draftForReply(options: DraftForReplyOptions): DraftSuggestion {
  if (options.template) {
    return templateDraft(options.template, "reply");
  }

  const draft = REPLY_DEFAULTS[options.reply.sentiment](options.reply, options.lead ?? null);
  return builtInDraft(draft, "reply");
}

export function draftForStaleLead(options: DraftForStaleLeadOptions): DraftSuggestion {
  if (options.template) {
    return templateDraft(options.template, "stale_follow_up");
  }

  return builtInDraft(
    {
      subject: "Krótki follow-up - Przypomnienie",
      body:
        "Wracam z krótkim follow-upem, bo od ostatniej wiadomości minęło kilka dni.\n\nW ramach przypomnienia wracam do wiadomości i proponuję krótki kolejny krok.",
    },
    "stale_follow_up",
  );
}

function templateDraft(template: Template, kind: DraftSuggestion["kind"]): DraftSuggestion {
  return {
    subject: template.subject,
    body: template.body,
    kind,
    source: "template",
    editable: true,
  };
}

function builtInDraft(draft: BuiltInDraft, kind: DraftSuggestion["kind"]): DraftSuggestion {
  return {
    subject: draft.subject,
    body: draft.body,
    kind,
    source: "built_in",
    editable: true,
  };
}
