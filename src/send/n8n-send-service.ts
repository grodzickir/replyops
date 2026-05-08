import type { SendCommand, SendResult, SendService } from "./send-service.js";

export interface N8nSendServiceOptions {
  webhookUrl: string;
  authHeader?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class MissingN8nConfigurationError extends Error {
  readonly code = "missing_n8n_configuration";

  constructor() {
    super("ReplyOps n8n webhook URL is required.");
    this.name = "MissingN8nConfigurationError";
  }
}

export function createN8nSendService(options: N8nSendServiceOptions): SendService {
  const webhookUrl = options.webhookUrl.trim();

  if (!webhookUrl) {
    throw new MissingN8nConfigurationError();
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return {
    async send(command: SendCommand): Promise<SendResult> {
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };

      if (options.authHeader) {
        headers.authorization = options.authHeader;
      }

      const response = await fetchImpl(webhookUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`ReplyOps send failed with status ${response.status}`);
      }

      const externalId = await readExternalId(response);
      return externalId ? { status: "sent", externalId } : { status: "sent" };
    },
  };
}

async function readExternalId(response: Response): Promise<string | undefined> {
  try {
    const payload = (await response.json()) as { externalId?: unknown };
    return typeof payload.externalId === "string" && payload.externalId.trim() ? payload.externalId : undefined;
  } catch {
    return undefined;
  }
}
