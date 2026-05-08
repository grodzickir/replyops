import { UnsupportedSourceCapabilityError } from "./plugins/source-plugin.js";

export interface FormatUserFacingErrorOptions {
  debug?: boolean;
  command: string;
}

const NORMAL_MISSING_SOURCE_CREDENTIALS =
  "Brakuje dostępu do danych. Uruchom ./bin/replyops sync --debug, żeby zobaczyć szczegóły konfiguracji.";
const NORMAL_UNSUPPORTED_CAPABILITY = "Wybrane źródło danych nie obsługuje tej operacji.";
const NORMAL_NETWORK_FAILURE = "Nie udało się połączyć ze źródłem danych. Sprawdź połączenie i spróbuj ponownie.";
const GENERIC_NORMAL_FAILURE = "Nie udało się wykonać operacji ReplyOps. Uruchom ponownie z --debug, żeby zobaczyć szczegóły.";

export function formatUserFacingError(error: unknown, { debug }: FormatUserFacingErrorOptions): string {
  if (isCode(error, "missing_source_credentials")) {
    return debug ? sanitizeDebugMessage(error) : NORMAL_MISSING_SOURCE_CREDENTIALS;
  }

  if (error instanceof UnsupportedSourceCapabilityError || isCode(error, "unsupported_capability")) {
    return debug ? sanitizeDebugMessage(error) : NORMAL_UNSUPPORTED_CAPABILITY;
  }

  if (isCode(error, "source_network") || isLikelyNetworkFailure(error)) {
    return debug ? sanitizeDebugMessage(error) : NORMAL_NETWORK_FAILURE;
  }

  return debug ? sanitizeDebugMessage(error) : GENERIC_NORMAL_FAILURE;
}

function isCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === code);
}

function isLikelyNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  return /fetch|network|socket|econn|timeout|failed to connect/i.test(error.message);
}

function sanitizeDebugMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replaceAll(/pat_[A-Za-z0-9_=-]+/g, "[REDACTED]")
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replaceAll(/AIRTABLE_PAT=([^\s]+)/g, "AIRTABLE_PAT=[REDACTED]");
}
