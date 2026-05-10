import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createDefaultConfig,
  loadReplyOpsConfig,
  resolveConfigPath,
  saveReplyOpsConfig,
} from "./config/store.js";
import type { KnownSourceOfTruth, ReplyOpsConfig, SourcePluginConfig } from "./config/types.js";
import { openDatabase, resolveDatabasePath } from "./db/connection.js";
import { migrate } from "./db/migrations.js";
import {
  findLeadsByIds,
  findReplyById,
  findTemplateByCategory,
  getSetting,
  listRecentSentMessages,
  listFreshLeads,
  listSentMessagesForLeadIds,
  listTemplates,
  recordSyncRun,
  saveSourceConfig,
  setSetting,
  upsertLead,
  upsertLeadActivity,
  upsertReply,
  upsertSentMessage,
  upsertTemplate,
} from "./db/repositories.js";
import type { Lead, LeadActivity, Reply, SentMessage, SourceConfigRecord, SyncRun, Template } from "./domain/types.js";
import { formatUserFacingError } from "./errors.js";
import { createAirtablePlugin, MissingAirtableCredentialsError } from "./plugins/airtable-plugin.js";
import { createLocalPlugin } from "./plugins/local-plugin.js";
import { createSamplePlugin } from "./plugins/sample-plugin.js";
import type { SourcePlugin } from "./plugins/source-plugin.js";
import { buildReviewQueue, type ReviewItem } from "./review/review-service.js";
import { buildStaleLeadQueue, type StaleLeadReviewItem } from "./review/stale-service.js";
import { createMockSendService } from "./send/mock-send-service.js";
import { createN8nSendService, MissingN8nConfigurationError } from "./send/n8n-send-service.js";
import {
  createSendCommandIdempotencyKey,
  sendApprovedDraft,
  type SendCommand,
  type SendService,
} from "./send/send-service.js";
import { syncCursorIntent, syncSource, type SyncIntent } from "./sync/sync-service.js";

const COMMANDS = [
  "init",
  "status",
  "doctor",
  "db",
  "sync",
  "review",
  "leads",
  "stale",
  "settings",
  "templates",
  "send",
  "sent",
  "scenario",
] as const;
const SUPPORTED_INIT_SOURCES = ["sqlite", "airtable"] as const;
const TEMPLATE_CATEGORIES = [
  "first_contact",
  "followup_interested",
  "thanks_negative",
  "positive",
  "neutral",
  "negative",
  "ooo",
  "bounce",
  "stale_follow_up",
] as const;

type Command = (typeof COMMANDS)[number];

function printHelp(): void {
  console.log(`ReplyOps Studio

Usage:
  replyops <command> [options]

Commands:
  init      Initialize local ReplyOps configuration
  status    Show local ReplyOps configuration status
  doctor    Check local ReplyOps setup
  db        Manage local ReplyOps database
  sync      Sync activity from the configured source
  review    Show replies that need action
  leads     Show local leads that are ready for first contact
  stale     Show contacts ready for follow-up
  settings  Manage local ReplyOps settings
  templates Manage local reply templates
  send      Send an approved final response
  sent      Show local sent message history
  scenario  Load or simulate local demo scenarios

Options:
  --help    Show this help message`);
}

function isCommand(value: string | undefined): value is Command {
  return COMMANDS.includes(value as Command);
}

function isSupportedInitSource(value: string | undefined): value is KnownSourceOfTruth {
  return SUPPORTED_INIT_SOURCES.includes(value as KnownSourceOfTruth);
}

function readOption(argv: string[], option: string): string | undefined {
  const optionIndex = argv.indexOf(option);
  if (optionIndex === -1) {
    return undefined;
  }

  return argv[optionIndex + 1];
}

async function initCommand(argv: string[]): Promise<number> {
  const source = readOption(argv, "--source");
  const yes = argv.includes("--yes");

  if (!yes) {
    console.error("ReplyOps init is non-interactive for now. Re-run with --yes.");
    return 1;
  }

  if (!isSupportedInitSource(source)) {
    console.error("Unsupported source. Use --source sqlite or --source airtable.");
    return 1;
  }

  const config = createDefaultConfig(source);
  await saveReplyOpsConfig(config);
  console.log(`ReplyOps initialized with ${source} as source of truth.`);
  console.log(`Config: ${resolveConfigPath()}`);
  printInitNextSteps(source);
  return 0;
}

function printInitNextSteps(source: KnownSourceOfTruth): void {
  console.log("Next steps:");
  console.log("- Run replyops db init before local review or sending work.");

  if (source === "sqlite") {
    console.log("- Use sample sync or scenario fixtures for a local demo without external services.");
  } else {
    console.log("- Configure Airtable credentials outside git before syncing real source data.");
  }

  console.log("- Real email delivery stays disabled until n8n is configured.");
  console.log("- To enable n8n, follow docs/replyops-studio/n8n-send-webhook.md and keep the webhook URL outside git.");
  console.log("- Agents should run replyops doctor first; if dependencies are missing, ask before running npm install.");
}

async function statusCommand(argv: string[] = []): Promise<number> {
  const debug = isDebug(argv);
  const config = await loadReplyOpsConfig();

  if (!config) {
    console.log("ReplyOps is not initialized. Run replyops init --source sqlite --yes.");
    return 1;
  }

  console.log("ReplyOps status");
  console.log(`Source of truth: ${config.sourceOfTruth}`);
  console.log(`Active source: ${config.activeSource}`);
  console.log(`Database path: ${config.databasePath}`);

  try {
    const plugin = createStatusPlugin(config);
    const health = await plugin.healthCheck();

    if (health.status !== "ok") {
      throw health.status === "needs_configuration" && plugin.id === "airtable"
        ? new MissingAirtableCredentialsError()
        : new Error(health.message ?? "Source health check failed.");
    }

    return 0;
  } catch (error) {
    console.error(formatUserFacingError(error, { debug, command: "status" }));
    return 1;
  }
}

async function doctorCommand(): Promise<number> {
  if (!process.versions.node) {
    console.error("Node.js is required for ReplyOps. Ask the user before installing it.");
    return 1;
  }

  console.log("Node.js: ok");

  if (!(await fileExists(path.join(projectRoot, "package-lock.json")))) {
    console.error("package-lock.json is missing; this project expects npm.");
    return 1;
  }

  if (!(await packageJsonHasScripts())) {
    console.error("package.json is missing npm scripts.");
    return 1;
  }

  console.log("npm: ok");

  if (!(await fileExists(path.join(projectRoot, "node_modules", ".bin", "tsx")))) {
    console.error("Project dependencies are missing. Ask the user before running npm install.");
    return 1;
  }

  console.log("Project dependencies: ok");
  console.log("ReplyOps setup is ready.");
  return 0;
}

async function dbCommand(argv: string[]): Promise<number> {
  const [subcommand] = argv;

  if (subcommand !== "init" && subcommand !== "seed") {
    console.error("Unsupported db command. Use replyops db init or replyops db seed.");
    return 1;
  }

  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);

    if (subcommand === "seed") {
      seedLocalPrimaryData(db);
    } else {
      ensureStarterDefaults(db);
    }
  } finally {
    db.close();
  }

  console.log(subcommand === "seed" ? "Local ReplyOps demo data is ready." : "Local ReplyOps database is ready.");
  return 0;
}

async function scenarioCommand(argv: string[]): Promise<number> {
  const [subcommand] = argv;

  if (subcommand === "list") {
    return await listScenarioCommand();
  }

  if (subcommand !== "seed" && subcommand !== "simulate") {
    console.error("Unsupported scenario command. Use replyops scenario list, seed, or simulate.");
    return 1;
  }

  const fixturePath = await resolveScenarioFixturePath(readOption(argv, "--from") ?? argv[1]);
  if (!fixturePath) {
    console.error("Podaj scenariusz przez --from albo nazwę z replyops scenario list.");
    return 1;
  }

  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    ensureStarterDefaults(db);
    const fixture = await loadScenarioFixture(fixturePath);
    const counts = applyScenarioFixture(db, fixture, subcommand);

    console.log(
      `Scenario ${subcommand} applied: ${counts.leads} leads, ${counts.leadUpdates} lead updates, ${counts.replies} replies, ${counts.activities} activities, ${counts.sentMessages} sent messages.`,
    );
    if (counts.templates > 0) {
      console.log(`Scenario templates applied: ${counts.templates}.`);
    }
    return 0;
  } catch (error) {
    console.error(formatUserFacingError(error, { debug: isDebug(argv), command: "scenario" }));
    return 1;
  } finally {
    db.close();
  }
}

async function leadsCommand(argv: string[]): Promise<number> {
  if (!argv.includes("--fresh")) {
    console.error("Unsupported leads command. Use replyops leads --fresh.");
    return 1;
  }

  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    ensureStarterDefaults(db);
    const leads = listFreshLeads(db, parsePositiveInteger(readOption(argv, "--limit"), 20));

    if (leads.length === 0) {
      console.log("Brak świeżych leadów do pierwszego kontaktu.");
      return 0;
    }

    console.log(`Świeże leady: ${leads.length}`);
    for (const lead of leads) {
      console.log(`ID: ${lead.id}`);
      console.log(`Kontakt: ${lead.name ? `${lead.name} <${lead.email}>` : lead.email}`);
      if (lead.company) {
        console.log(`Firma: ${lead.company}`);
      }
      console.log("");
    }
    console.log("Sugestia: użyj template'u first_contact i zapytaj o wysyłkę do wybranych leadów.");
    return 0;
  } finally {
    db.close();
  }
}

async function syncCommand(argv: string[]): Promise<number> {
  const debug = isDebug(argv);
  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    const plugin = createSyncPlugin(argv, config, db);
    const intent = createSyncIntent(argv, db, plugin.id);
    const result = await syncSource({ db, plugin, intent });

    console.log(
      `Synced ${result.counts.leads} leads, ${result.counts.replies} replies, ${result.counts.activities} activities, and ${result.counts.sentMessages} sent messages.`,
    );
    return 0;
  } catch (error) {
    console.error(formatUserFacingError(error, { debug, command: "sync" }));
    return 1;
  } finally {
    db.close();
  }
}

async function reviewCommand(argv: string[]): Promise<number> {
  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    ensureStarterDefaults(db);
    const queue = buildReviewQueue({ db, limit: parsePositiveInteger(readOption(argv, "--limit"), 20) });

    if (queue.length === 0) {
      console.log("Brak odpowiedzi wymagających działania.");
      return 0;
    }

    for (const item of queue) {
      printReviewItem(item);
    }

    return 0;
  } finally {
    db.close();
  }
}

async function staleCommand(argv: string[]): Promise<number> {
  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);
  const nowOption = readOption(argv, "--now");
  const now = parseOptionalIsoDate(nowOption);

  if (nowOption && !now) {
    console.error("Podaj poprawną datę ISO przez --now.");
    return 1;
  }

  try {
    migrate(db);
    ensureStarterDefaults(db);
    const queue = buildStaleLeadQueue({
      db,
      now: now ?? undefined,
      staleDays: parseStrictPositiveInteger(readOption(argv, "--days")) ?? undefined,
    });

    if (queue.length === 0) {
      console.log("Brak zaległych kontaktów do follow-upu.");
      return 0;
    }

    for (const item of queue) {
      printStaleItem(item);
    }

    return 0;
  } finally {
    db.close();
  }
}

async function settingsCommand(argv: string[]): Promise<number> {
  const [subcommand] = argv;

  if (subcommand !== "stale-days") {
    console.error("Unsupported settings command. Use replyops settings stale-days.");
    return 1;
  }

  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    ensureStarterDefaults(db);
    const daysToSet = readOption(argv, "--set");

    if (daysToSet !== undefined) {
      const parsedDays = parseStrictPositiveInteger(daysToSet);

      if (!parsedDays) {
        console.error("Podaj dodatnią liczbę całkowitą dni.");
        return 1;
      }

      setSetting(db, {
        key: "staleLeadDays",
        value: String(parsedDays),
        updatedAt: new Date().toISOString(),
      });
      console.log(`Stale lead threshold updated to ${parsedDays} days.`);
      return 0;
    }

    const staleDays = getSetting(db, "staleLeadDays")?.value ?? "3";
    console.log(`Stale lead threshold: ${staleDays} days`);
    return 0;
  } finally {
    db.close();
  }
}

async function templatesCommand(argv: string[]): Promise<number> {
  const [subcommand, rawCategory] = argv;
  const category = normalizeTemplateCategory(rawCategory);
  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    ensureStarterDefaults(db);

    if (subcommand === "list") {
      for (const template of listTemplates(db)) {
        console.log(`${template.category} - ${template.name}`);
      }
      return 0;
    }

    if (subcommand === "show") {
      if (!isTemplateCategory(category)) {
        console.error("Unknown template category.");
        return 1;
      }

      const template = findTemplateByCategory(db, category);
      if (!template) {
        console.error("Unknown template category.");
        return 1;
      }

      console.log(`Category: ${template.category}`);
      console.log(`Subject: ${template.subject}`);
      console.log(`Body:\n${template.body}`);
      return 0;
    }

    if (subcommand === "update") {
      return await updateTemplateCommand(db, argv, category);
    }

    if (subcommand === "reset") {
      if (!argv.includes("--yes")) {
        console.error("Template reset is non-interactive. Re-run with --yes.");
        return 1;
      }

      for (const template of createStarterTemplates(new Date().toISOString())) {
        upsertTemplate(db, template);
      }

      console.log("Starter templates restored.");
      return 0;
    }

    console.error("Unsupported templates command. Use replyops templates list, show, update, or reset.");
    return 1;
  } finally {
    db.close();
  }
}

async function updateTemplateCommand(
  db: ReturnType<typeof openDatabase>,
  argv: string[],
  category: string | undefined,
): Promise<number> {
  if (!isTemplateCategory(category)) {
    console.error("Unknown template category.");
    return 1;
  }

  const subject = readOption(argv, "--subject");
  if (!subject) {
    console.error("Podaj temat szablonu przez --subject.");
    return 1;
  }

  const bodyFile = readOption(argv, "--body-file");
  if (!bodyFile) {
    console.error("Podaj plik z treścią szablonu przez --body-file.");
    return 1;
  }

  const existing = findTemplateByCategory(db, category);
  const timestamp = new Date().toISOString();
  const body = await readFile(bodyFile, "utf8");

  upsertTemplate(db, {
    id: existing?.id ?? templateIdForCategory(category),
    name: existing?.name ?? templateNameForCategory(category),
    category,
    subject,
    body,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  });

  console.log(`Template ${category} updated.`);
  return 0;
}

async function sendCommand(argv: string[]): Promise<number> {
  const debug = isDebug(argv);
  const replyId = readOption(argv, "--reply");
  const staleLeadId = readOption(argv, "--stale");
  const leadId = readOption(argv, "--lead");
  const bodyFile = readOption(argv, "--body-file");
  const subject = readOption(argv, "--subject");

  if ([replyId, staleLeadId, leadId].filter(Boolean).length !== 1) {
    console.error("Wskaż dokładnie jedną wiadomość: --reply <reply-id>, --stale <lead-id> albo --lead <lead-id>.");
    return 1;
  }

  if (!argv.includes("--approve")) {
    console.error("Wysyłka wymaga jawnego potwierdzenia: dodaj --approve.");
    return 1;
  }

  if (!bodyFile) {
    console.error("Podaj plik z finalną treścią przez --body-file.");
    return 1;
  }

  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    const body = await readFile(bodyFile, "utf8");
    const command = replyId
      ? createReplySendCommand(db, replyId, subject, body)
      : staleLeadId
        ? createStaleSendCommand(db, staleLeadId, subject, body)
        : createLeadSendCommand(db, String(leadId), subject, body);
    const sendService = createCliSendService(argv);

    await sendApprovedDraft({ db, sendService, command });
    console.log("Odpowiedź wysłana i zapisana lokalnie.");
    return 0;
  } catch (error) {
    if (error instanceof MissingN8nConfigurationError) {
      console.error(
        debug
          ? "Brakuje konfiguracji wysyłki: ustaw REPLYOPS_N8N_WEBHOOK_URL oraz opcjonalnie REPLYOPS_N8N_AUTH_HEADER."
          : "Brakuje konfiguracji wysyłki. Uruchom ponownie z --debug, żeby zobaczyć szczegóły.",
      );
      return 1;
    }

    console.error(formatUserFacingError(error, { debug, command: "send" }));
    return 1;
  } finally {
    db.close();
  }
}

function createLeadSendCommand(
  db: ReturnType<typeof openDatabase>,
  leadId: string,
  subject: string | undefined,
  body: string,
): SendCommand {
  const lead = findLeadsByIds(db, [leadId])[0];

  if (!lead) {
    throw new Error("Nie znaleziono leada do pierwszego kontaktu.");
  }

  const commandBase = {
    leadId: lead.id,
    kind: "first_contact" as const,
    toEmail: lead.email,
    subject: subject ?? "Krótka wiadomość",
    body,
    approved: true as const,
  };

  return {
    ...commandBase,
    idempotencyKey: createSendCommandIdempotencyKey(commandBase),
  };
}

async function sentCommand(argv: string[]): Promise<number> {
  const config = await loadReplyOpsConfig();
  const databasePath = resolveDatabasePath(config);
  const db = openDatabase(databasePath);

  try {
    migrate(db);
    const leadId = readOption(argv, "--lead");
    const messages = leadId
      ? listSentMessagesForLeadIds(db, [leadId])
      : listRecentSentMessages(db, parsePositiveInteger(readOption(argv, "--recent"), 20));

    if (messages.length === 0) {
      console.log("Brak zapisanych wysłanych wiadomości.");
      return 0;
    }

    for (const message of messages) {
      console.log(`Do: ${message.toEmail}`);
      console.log(`Temat: ${message.subject}`);
      console.log(`Treść: ${message.body}`);
      console.log(`Wysłano: ${message.sentAt}`);
      console.log("");
    }

    return 0;
  } finally {
    db.close();
  }
}

function createStatusPlugin(config: ReplyOpsConfig): SourcePlugin {
  if (config.activeSource === "airtable") {
    return createConfiguredAirtablePlugin(config.sources.airtable);
  }

  return {
    id: config.activeSource,
    label: config.sources[config.activeSource]?.label ?? config.activeSource,
    capabilities: [],
    healthCheck: async () => ({ status: "ok" }),
  };
}

function createSyncPlugin(argv: string[], config: ReplyOpsConfig | null, db: ReturnType<typeof openDatabase>): SourcePlugin {
  if (argv.includes("--sample")) {
    return createSamplePlugin();
  }

  const activeSource = config?.activeSource ?? "sqlite";
  if (activeSource === "sqlite" || activeSource === "local-primary") {
    return createLocalPlugin({ db });
  }

  if (activeSource === "airtable") {
    return createConfiguredAirtablePlugin(config?.sources.airtable);
  }

  throw new Error(`Unsupported active source: ${activeSource}`);
}

function createConfiguredAirtablePlugin(sourceConfig: SourcePluginConfig | undefined): SourcePlugin {
  const tokenEnv = stringConfig(sourceConfig, "tokenEnv") ?? "AIRTABLE_PAT";
  const baseIdEnv = stringConfig(sourceConfig, "baseIdEnv") ?? "AIRTABLE_BASE_ID";

  return createAirtablePlugin({
    apiKey: process.env[tokenEnv],
    baseId: process.env[baseIdEnv],
  });
}

function createReplySendCommand(
  db: ReturnType<typeof openDatabase>,
  replyId: string,
  subject: string | undefined,
  body: string,
): SendCommand {
  const reply = findReplyById(db, replyId);

  if (!reply) {
    throw new Error("Nie znaleziono odpowiedzi do wysłania.");
  }

  const lead = findLeadsByIds(db, [reply.leadId])[0];

  if (!lead) {
    throw new Error("Nie znaleziono kontaktu dla tej odpowiedzi.");
  }

  const commandBase = {
    leadId: lead.id,
    replyId: reply.id,
    kind: "reply" as const,
    toEmail: lead.email,
    subject: subject ?? `Re: ${reply.subject}`,
    body,
    approved: true as const,
  };

  return {
    ...commandBase,
    idempotencyKey: createSendCommandIdempotencyKey(commandBase),
  };
}

function createStaleSendCommand(
  db: ReturnType<typeof openDatabase>,
  leadId: string,
  subject: string | undefined,
  body: string,
): SendCommand {
  const lead = findLeadsByIds(db, [leadId])[0];

  if (!lead) {
    throw new Error("Nie znaleziono kontaktu do follow-upu.");
  }

  const commandBase = {
    leadId: lead.id,
    kind: "stale_follow_up" as const,
    toEmail: lead.email,
    subject: subject ?? "Krótki follow-up",
    body,
    approved: true as const,
  };

  return {
    ...commandBase,
    idempotencyKey: createSendCommandIdempotencyKey(commandBase),
  };
}

function createCliSendService(argv: string[]): SendService {
  if (argv.includes("--mock")) {
    return createMockSendService();
  }

  const n8nWebhookUrl = process.env.REPLYOPS_N8N_WEBHOOK_URL ?? "";
  const n8nAuthHeader = process.env.REPLYOPS_N8N_AUTH_HEADER;
  return createN8nSendService({ webhookUrl: n8nWebhookUrl, authHeader: n8nAuthHeader });
}

function printReviewItem(item: ReviewItem): void {
  console.log(`Nadawca: ${item.lead?.name ? `${item.lead.name} <${item.reply.email}>` : item.reply.email}`);
  console.log(`Temat: ${item.reply.subject}`);
  console.log(`Treść: ${item.reply.body}`);
  console.log(`Klasyfikacja: ${item.classificationLabel}`);
  console.log(`Następny krok: ${item.nextStep}`);
  console.log(`Szkic odpowiedzi: ${item.draft.subject}\n${item.draft.body}`);
  console.log("");
}

function printStaleItem(item: StaleLeadReviewItem): void {
  console.log(`Kontakt: ${item.lead.name ? `${item.lead.name} <${item.lead.email}>` : item.lead.email}`);
  console.log(`Ostatnia wiadomość: ${item.lastSentAt}`);
  console.log(`Dni bez odpowiedzi: ${item.daysSinceLastSent}`);
  console.log(`Szkic follow-upu: ${item.draft.subject}\n${item.draft.body}`);
  console.log("");
}

function createSyncIntent(argv: string[], db: ReturnType<typeof openDatabase>, source: string): SyncIntent {
  const recent = readOption(argv, "--recent");
  const lead = readOption(argv, "--lead");
  const leads = readOption(argv, "--leads");

  if (recent) {
    return { type: "recent", limit: Number(recent) };
  }

  if (lead) {
    return lead.includes("@") ? { type: "lead", email: lead } : { type: "lead", leadId: lead };
  }

  if (leads) {
    const values = leads.split(",").map((value) => value.trim()).filter(Boolean);
    return {
      type: "leads",
      leadIds: values.filter((value) => !value.includes("@")),
      emails: values.filter((value) => value.includes("@")),
    };
  }

  return syncCursorIntent(db, source);
}

interface ScenarioFixture {
  id?: string;
  name?: string;
  source?: string;
  timestamp?: string;
  settings?: {
    staleLeadDays?: number;
  };
  templates?: Array<{
    id?: string;
    name?: string;
    category: string;
    subject: string;
    body: string;
  }>;
  leads?: Array<{
    id: string;
    email: string;
    name?: string | null;
    company?: string | null;
    status?: string;
  }>;
  leadUpdates?: Array<{
    id: string;
    status: string;
  }>;
  replies?: Array<{
    id: string;
    leadId: string;
    email: string;
    subject: string;
    body: string;
    sentiment: Reply["sentiment"];
    receivedAt: string;
  }>;
  activities?: Array<{
    id: string;
    leadId: string;
    type: string;
    summary: string;
    occurredAt: string;
    metadata?: Record<string, unknown> | null;
  }>;
  sentMessages?: Array<{
    id: string;
    leadId: string;
    toEmail: string;
    subject: string;
    body: string;
    status?: string;
    sentAt: string;
  }>;
}

interface ScenarioCounts {
  leads: number;
  leadUpdates: number;
  replies: number;
  activities: number;
  sentMessages: number;
  templates: number;
}

async function loadScenarioFixture(fixturePath: string): Promise<ScenarioFixture> {
  const rawFixture = await readFile(path.resolve(fixturePath), "utf8");
  const fixture = JSON.parse(rawFixture) as ScenarioFixture;

  if (!fixture || typeof fixture !== "object") {
    throw new Error("Scenario fixture must be a JSON object.");
  }

  return fixture;
}

function applyScenarioFixture(
  db: ReturnType<typeof openDatabase>,
  fixture: ScenarioFixture,
  mode: "seed" | "simulate",
): ScenarioCounts {
  const timestamp = fixture.timestamp ?? new Date().toISOString();
  const source = fixture.source ?? "scenario";
  const counts: ScenarioCounts = {
    leads: 0,
    leadUpdates: 0,
    replies: 0,
    activities: 0,
    sentMessages: 0,
    templates: 0,
  };

  for (const lead of fixture.leads ?? []) {
    upsertLead(db, {
      id: lead.id,
      email: lead.email,
      name: lead.name ?? null,
      company: lead.company ?? null,
      status: lead.status ?? "active",
      sourcePlugin: source,
      sourceExternalId: lead.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    counts.leads += 1;
  }

  for (const leadUpdate of fixture.leadUpdates ?? []) {
    db.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE id = ?").run(
      leadUpdate.status,
      timestamp,
      leadUpdate.id,
    );
    counts.leadUpdates += 1;
  }

  for (const reply of fixture.replies ?? []) {
    upsertReply(db, {
      id: reply.id,
      leadId: reply.leadId,
      email: reply.email,
      subject: reply.subject,
      body: reply.body,
      sentiment: reply.sentiment,
      receivedAt: reply.receivedAt,
      sourcePlugin: source,
      sourceExternalId: reply.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    counts.replies += 1;
  }

  for (const activity of fixture.activities ?? []) {
    upsertLeadActivity(db, {
      id: activity.id,
      leadId: activity.leadId,
      type: activity.type,
      summary: activity.summary,
      occurredAt: activity.occurredAt,
      metadata: activity.metadata ?? null,
      sourcePlugin: source,
      sourceExternalId: activity.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    counts.activities += 1;
  }

  for (const message of fixture.sentMessages ?? []) {
    upsertSentMessage(db, {
      id: message.id,
      leadId: message.leadId,
      toEmail: message.toEmail,
      subject: message.subject,
      body: message.body,
      status: message.status ?? "sent",
      sentAt: message.sentAt,
      sourcePlugin: source,
      sourceExternalId: message.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    counts.sentMessages += 1;
  }

  if (fixture.settings?.staleLeadDays) {
    setSetting(db, {
      key: "staleLeadDays",
      value: String(fixture.settings.staleLeadDays),
      updatedAt: timestamp,
    });
  }

  for (const template of fixture.templates ?? []) {
    const category = normalizeTemplateCategory(template.category);
    if (!isTemplateCategory(category)) {
      throw new Error(`Unknown scenario template category: ${template.category}`);
    }

    upsertTemplate(db, {
      id: template.id ?? templateIdForCategory(category),
      name: template.name ?? templateNameForCategory(category),
      category,
      subject: template.subject,
      body: template.body,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    counts.templates += 1;
  }

  saveSourceConfig(db, {
    id: source,
    plugin: "scenario",
    label: fixture.name ?? "ReplyOps scenario",
    config: { mode },
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  recordSyncRun(db, {
    id: `scenario-${fixture.id ?? mode}`,
    source,
    status: "success",
    startedAt: timestamp,
    completedAt: timestamp,
    message: fixture.name ?? `Scenario ${mode}`,
  });

  return counts;
}

async function listScenarioCommand(): Promise<number> {
  const scenarioFiles = await collectScenarioFiles(path.join(projectRoot, "scenarios"));

  if (scenarioFiles.length === 0) {
    console.log("Brak zdefiniowanych scenariuszy.");
    return 0;
  }

  console.log("Dostępne scenariusze:");
  for (const scenarioFile of scenarioFiles) {
    console.log(`- ${path.relative(path.join(projectRoot, "scenarios"), scenarioFile).replace(/\.json$/, "")}`);
  }
  return 0;
}

async function resolveScenarioFixturePath(value: string | undefined): Promise<string | null> {
  if (!value) {
    return null;
  }

  const candidates = [
    path.isAbsolute(value) ? value : path.resolve(value),
    path.join(projectRoot, "scenarios", value),
    path.join(projectRoot, "scenarios", value.endsWith(".json") ? value : `${value}.json`),
  ];

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return path.join(projectRoot, "scenarios", value.endsWith(".json") ? value : `${value}.json`);
}

async function collectScenarioFiles(directory: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectScenarioFiles(entryPath)));
    } else if (entry.name.endsWith(".json")) {
      files.push(entryPath);
    }
  }
  return files.sort();
}

function stringConfig(sourceConfig: SourcePluginConfig | undefined, key: string): string | undefined {
  const value = sourceConfig?.config[key];
  return typeof value === "string" ? value : undefined;
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = value ? Number(value) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseStrictPositiveInteger(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseOptionalIsoDate(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isDebug(argv: string[]): boolean {
  return argv.includes("--debug") || process.env.REPLYOPS_DEBUG === "1";
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function packageJsonHasScripts(): Promise<boolean> {
  try {
    const packageJson = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8")) as {
      scripts?: unknown;
    };
    return Boolean(packageJson.scripts && typeof packageJson.scripts === "object");
  } catch {
    return false;
  }
}

function ensureStarterDefaults(db: ReturnType<typeof openDatabase>): void {
  const now = new Date().toISOString();

  if (!getSetting(db, "staleLeadDays")) {
    setSetting(db, {
      key: "staleLeadDays",
      value: "3",
      updatedAt: now,
    });
  }

  for (const template of createStarterTemplates(now)) {
    if (!findTemplateByCategory(db, template.category)) {
      upsertTemplate(db, template);
    }
  }
}

function seedLocalPrimaryData(db: ReturnType<typeof openDatabase>): void {
  const now = "2026-04-27T12:00:00.000Z";
  const leads: Lead[] = [
    {
      id: "demo-lead-alina",
      email: "demo-alina@example.com",
      name: "Alina Nowak",
      company: "Demo Co",
      status: "active",
      sourcePlugin: "sqlite",
      sourceExternalId: "demo-lead-alina",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "demo-lead-bogdan",
      email: "demo-bogdan@example.com",
      name: "Bogdan Kowalski",
      company: "Example Labs",
      status: "active",
      sourcePlugin: "sqlite",
      sourceExternalId: "demo-lead-bogdan",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const lead of leads) {
    upsertLead(db, lead);
  }

  const replies: Reply[] = [
    createDemoReply("demo-reply-positive", "demo-lead-alina", "demo-alina@example.com", "positive", "Interested", "This looks useful. Can we talk next week?", "2026-04-27T11:00:00.000Z"),
    createDemoReply("demo-reply-neutral", "demo-lead-alina", "demo-alina@example.com", "neutral", "More details", "Please send the short overview first.", "2026-04-27T10:00:00.000Z"),
    createDemoReply("demo-reply-negative", "demo-lead-bogdan", "demo-bogdan@example.com", "negative", "Not a fit", "We are not looking for this right now.", "2026-04-27T09:00:00.000Z"),
    createDemoReply("demo-reply-ooo", "demo-lead-bogdan", "demo-bogdan@example.com", "ooo", "Out of office", "I am away until Monday.", "2026-04-27T08:00:00.000Z"),
    createDemoReply("demo-reply-bounce", "demo-lead-bogdan", "demo-bogdan@example.com", "bounce", "Delivery failed", "Mailbox unavailable.", "2026-04-27T07:00:00.000Z"),
  ];

  for (const reply of replies) {
    upsertReply(db, reply);
  }

  const activity: LeadActivity = {
    id: "demo-activity-1",
    leadId: "demo-lead-alina",
    type: "note",
    summary: "Requested a concise product overview.",
    occurredAt: "2026-04-27T10:30:00.000Z",
    metadata: { source: "seed" },
    sourcePlugin: "sqlite",
    sourceExternalId: "demo-activity-1",
    createdAt: now,
    updatedAt: now,
  };
  upsertLeadActivity(db, activity);

  const sentMessage: SentMessage = {
    id: "demo-sent-1",
    leadId: "demo-lead-alina",
    toEmail: "demo-alina@example.com",
    subject: "Re: Interested",
    body: "Thanks for replying. Here are suggested next steps.",
    status: "sent",
    sentAt: "2026-04-27T10:45:00.000Z",
    sourcePlugin: "sqlite",
    sourceExternalId: "demo-sent-1",
    createdAt: now,
    updatedAt: now,
  };
  upsertSentMessage(db, sentMessage);

  for (const template of createStarterTemplates(now)) {
    upsertTemplate(db, template);
  }

  setSetting(db, {
    key: "staleLeadDays",
    value: "3",
    updatedAt: now,
  });

  const sourceConfig: SourceConfigRecord = {
    id: "sqlite",
    plugin: "sqlite",
    label: "Local SQLite",
    config: { mode: "localPrimary" },
    createdAt: now,
    updatedAt: now,
  };
  saveSourceConfig(db, sourceConfig);

  const syncRun: SyncRun = {
    id: "demo-sync-run",
    source: "sqlite",
    status: "success",
    startedAt: now,
    completedAt: now,
    message: "Seeded local-primary demo data",
  };
  recordSyncRun(db, syncRun);
}

function createDemoReply(
  id: string,
  leadId: string,
  email: string,
  sentiment: Reply["sentiment"],
  subject: string,
  body: string,
  receivedAt: string,
): Reply {
  const now = "2026-04-27T12:00:00.000Z";

  return {
    id,
    leadId,
    email,
    subject,
    body,
    sentiment,
    receivedAt,
    sourcePlugin: "sqlite",
    sourceExternalId: id,
    createdAt: now,
    updatedAt: now,
  };
}

function createStarterTemplates(timestamp: string): Template[] {
  return [
    ["template-first-contact", "First contact", "first_contact", "Czy warto sprawdzić ReplyOps?", "Cześć, widzę przestrzeń na spokojniejsze ogarnianie odpowiedzi z cold maili. ReplyOps pomaga zobaczyć świeże leady, gotowe szkice i bezpiecznie wysłać wiadomość dopiero po akceptacji."],
    ["template-followup-interested", "Follow-up interested", "followup_interested", "Szczegóły i kolejny krok", "Dzięki za odpowiedź. ReplyOps porządkuje odpowiedzi, proponuje następny krok i pilnuje, żeby żadna wiadomość nie wyszła bez akceptacji. Chcesz zobaczyć krótki przykład na Waszym procesie?"],
    ["template-thanks-negative", "Thanks negative", "thanks_negative", "Dziękuję za odpowiedź", "Dzięki za jasną odpowiedź. Zamykam temat po swojej stronie i nie będę wracać z kolejnymi wiadomościami."],
    ["template-positive", "Positive reply", "positive", "Next steps", "Thanks for your reply. Here is a simple next step."],
    ["template-neutral", "Neutral reply", "neutral", "Quick overview", "Thanks for getting back to me. Here is the short overview."],
    ["template-negative", "Negative reply", "negative", "Thanks", "Thanks for letting me know. I will close the loop here."],
    ["template-ooo", "Out of office follow-up", "ooo", "Follow-up", "Thanks. I will follow up when you are back."],
    ["template-bounce", "Bounce follow-up", "bounce", "Contact update", "This address bounced. Please verify the contact before retrying."],
    ["template-stale-follow-up", "Stale follow-up", "stale_follow_up", "Quick follow-up", "I wanted to follow up on my last message and suggest a simple next step."],
  ].map(([id, name, category, subject, body]) => ({
    id,
    name,
    category,
    subject,
    body,
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
}

function normalizeTemplateCategory(value: string | undefined): string | undefined {
  return value?.trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
}

function isTemplateCategory(value: string | undefined): value is (typeof TEMPLATE_CATEGORIES)[number] {
  return Boolean(value && TEMPLATE_CATEGORIES.includes(value as (typeof TEMPLATE_CATEGORIES)[number]));
}

function templateIdForCategory(category: string): string {
  return `template-${category.replaceAll("_", "-")}`;
}

function templateNameForCategory(category: string): string {
  return category
    .split("_")
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

export async function run(argv = process.argv.slice(2)): Promise<number> {
  const [command] = argv;

  if (!command || command === "--help" || command === "-h") {
    printHelp();
    return 0;
  }

  if (!isCommand(command)) {
    console.error(`Unknown command: ${command}`);
    console.error("Run replyops --help for available commands.");
    return 1;
  }

  if (command === "init") {
    return initCommand(argv.slice(1));
  }

  if (command === "status") {
    return statusCommand(argv.slice(1));
  }

  if (command === "doctor") {
    return doctorCommand();
  }

  if (command === "db") {
    return dbCommand(argv.slice(1));
  }

  if (command === "sync") {
    return syncCommand(argv.slice(1));
  }

  if (command === "review") {
    return reviewCommand(argv.slice(1));
  }

  if (command === "leads") {
    return leadsCommand(argv.slice(1));
  }

  if (command === "stale") {
    return staleCommand(argv.slice(1));
  }

  if (command === "settings") {
    return settingsCommand(argv.slice(1));
  }

  if (command === "templates") {
    return templatesCommand(argv.slice(1));
  }

  if (command === "send") {
    return sendCommand(argv.slice(1));
  }

  if (command === "scenario") {
    return scenarioCommand(argv.slice(1));
  }

  return sentCommand(argv.slice(1));
}

const currentFile = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(currentFile), "..");
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";

if (currentFile === invokedFile) {
  const exitCode = await run();
  process.exitCode = exitCode;
}
