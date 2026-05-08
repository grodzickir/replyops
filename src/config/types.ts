export type KnownSourceOfTruth = "sqlite" | "airtable";
export type SourceOfTruth = KnownSourceOfTruth | (string & {});

export type PluginHealthStatus = "ready" | "needs_configuration" | "unknown";

export interface PluginHealth {
  status: PluginHealthStatus;
  requiredEnv?: string[];
  message?: string;
}

export interface SourcePluginConfig {
  id: string;
  sourceOfTruth: SourceOfTruth;
  label: string;
  plugin: string;
  config: Record<string, string | number | boolean | null>;
  health: PluginHealth;
}

export interface ReplyOpsConfig {
  version: 1;
  sourceOfTruth: SourceOfTruth;
  activeSource: string;
  databasePath: string;
  sources: Record<string, SourcePluginConfig>;
}
