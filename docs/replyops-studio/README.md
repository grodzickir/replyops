# ReplyOps Studio Walkthrough

ReplyOps Studio is operated through an AI conversation. The CLI exists as the deterministic execution layer, but normal user flow should not feel like running scripts.

## Demo Scenario

The public scenario is defined in `scenarios/replyops-showcase/`.

```bash
./bin/replyops scenario list
./bin/replyops scenario seed replyops-showcase/00-fresh-leads
./bin/replyops scenario simulate replyops-showcase/01-after-first-batch-replies
./bin/replyops scenario simulate replyops-showcase/02-after-second-round
```

The fixture files are intentionally small JSON documents. To add another demo, create another fixture and run it by name.

## Chat Transcript

**User:** ile mamy świeżych leadów?

**AI:** Mamy 12 świeżych leadów. Proponuję wysłać do nich pierwszy kontakt z template'u `first_contact`. Na początek mogę wysłać wiadomość tylko do pierwszych kilku osób, żeby sprawdzić reakcję.

**User:** jakie mamy zdefiniowane template'y?

**AI:** Najważniejsze template'y dla tego scenariusza:

- `first_contact` — pierwszy kontakt do świeżych leadów.
- `followup_interested` — odpowiedź do osób, które chcą więcej szczegółów.
- `thanks_negative` — uprzejme zamknięcie wątku po odmowie.

Są też techniczne template'y dla klasyfikacji odpowiedzi i zaległych follow-upów.

**User:** zmieńmy ton template'u first contact na troszkę bardziej luźny i na mówiący więcej zaletach naszego produktu

**AI:** Proponuję taką wersję:

Temat: Szybsza obsługa odpowiedzi z cold maili

Treść:
Cześć, piszę krótko, bo ReplyOps pomaga ogarnąć odpowiedzi z cold maili bez przekopywania inboxa.

W jednym miejscu widać świeże leady, gotowe szkice, status rozmów i bezpieczną wysyłkę dopiero po akceptacji.

Jeśli chcesz, pokażę na krótkim przykładzie, jak skraca to ręczną obsługę follow-upów.

Czy zapisać ten template?

**User:** tak

**AI:** Template zapisany. Czy wysłać tę wiadomość do wszystkich świeżych leadów?

**User:** na razie wyślij do pierwszych 5

**AI:** Wyślę pierwszy kontakt do 5 osób. Odbiorcy i treść są gotowe. Czy potwierdzasz wysyłkę do tych 5 osób?

**User:** potwierdzam

**AI:** Wysłane i zapisane w historii.

**System:** mija kilka dni; scenariusz dodaje odpowiedzi.

**User:** sprawdź odpowiedzi

**AI:** Mamy 4 odpowiedzi z pierwszej piątki:

- 3 osoby chcą szczegółów i warto wysłać im `followup_interested`.
- 1 osoba nie jest zainteresowana.
- 1 osoba nie odpowiedziała.

Czy wysłać follow-up do 3 zainteresowanych?

**User:** tak

**AI:** Wysłane do 3 zainteresowanych osób. Czy grzecznie podziękować osobie, która odmówiła?

**User:** tak

**AI:** Wiadomość z podziękowaniem wysłana. Jedna osoba nadal nie odpowiedziała. Czy przygotować krótkie przypomnienie?

**User:** tak

**AI:** Proponuję:

Temat: Krótkie przypomnienie

Treść:
Cześć, wracam z krótkim przypomnieniem. Czy temat jest nadal aktualny?

Czy zaakceptować i wysłać?

**User:** zaakceptuj i wyślij

**AI:** Przypomnienie wysłane. Zostało 7 nieruszonych leadów. Co z nimi robimy?

**User:** wyślij inicjalnego emaila do pozostałych użytkowników

**AI:** Wyślę pierwszy kontakt do pozostałych 7 leadów. Ponieważ to więcej niż dwie osoby, potrzebuję dodatkowego potwierdzenia batcha. Czy potwierdzasz wysyłkę?

**User:** potwierdzam

**AI:** Wysłane. Po kolejnych kilku dniach możemy sprawdzić drugą rundę odpowiedzi i przejść do umawiania spotkań.

## Maintainer Commands

These commands are here for maintainers and reviewers. The skill should call them internally and summarize the result in the user's language.

```bash
./bin/replyops doctor
./bin/replyops init --source sqlite --yes
./bin/replyops db init
./bin/replyops leads --fresh
./bin/replyops templates list
./bin/replyops templates show first-contact
./bin/replyops templates update first-contact --subject "Subject" --body-file /tmp/body.txt
./bin/replyops send --lead <lead-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
./bin/replyops review --limit 10
./bin/replyops send --reply <reply-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
./bin/replyops stale --now 2026-05-20T12:00:00.000Z
./bin/replyops send --stale <lead-id> --approve --subject "Subject" --body-file /tmp/body.txt --mock
```

## Boundaries

- The user sees a workflow, not commands.
- The agent does not expose raw IDs, file paths, provider names, table names, or environment variables unless diagnostics are requested.
- Vague confirmations approve wording only. Sending needs explicit approval.
- More than two recipients require a second batch confirmation.
- Real delivery goes through n8n; tests and demos use mock sends.

## Verification

```bash
npm test -- test/scenarios.test.ts
npm test
npm run typecheck
```
