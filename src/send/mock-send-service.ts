import type { SendCommand, SendService } from "./send-service.js";

export interface MockSendServiceOptions {
  fail?: boolean;
  externalIdPrefix?: string;
}

export interface MockSendService extends SendService {
  readonly commands: SendCommand[];
}

export function createMockSendService(options: MockSendServiceOptions = {}): MockSendService {
  const commands: SendCommand[] = [];
  const externalIdPrefix = options.externalIdPrefix ?? "mock-";

  return {
    get commands() {
      return [...commands];
    },

    async send(command: SendCommand) {
      commands.push(command);

      if (options.fail) {
        throw new Error("Mock send failed");
      }

      return {
        status: "sent",
        externalId: `${externalIdPrefix}${command.idempotencyKey}`,
      };
    },
  };
}
