import type {
  HttpProxySettingsResponse,
  InertSettingsCapabilities,
  ModelsCapabilities,
  PluginsBulkResponse,
  PluginsCapabilities,
  PluginsResponse,
  PluginUpdateResult,
  ProjectTrustResponse,
  ProjectTrustStatus,
  SkillContentResponse,
  SkillInfo,
  SkillInstallScope,
  SkillToggleResult,
  SkillUpdateResult,
  SkillsCapabilities,
  SkillsResponse,
  SubagentProfilesResponse,
  SubagentSettingsResponse,
  SubagentsCapabilities,
  ToolSettingsResponse,
  TrustCapabilities,
} from "../api-types";
import type { ModelsData } from "../models-cache";
import type { SubagentProfile } from "../subagents";
import type { NoticeSettings } from "../transcript-notices";

/** A refusal a settings adapter raises; routes map it to their existing HTTP status and JSON shape. */
export class SettingsRefusal extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SettingsRefusal";
  }
}

export type QueueMode = "one-at-a-time" | "all";
export interface QueueModesPayload {
  steeringMode: QueueMode;
  followUpMode: QueueMode;
}

export interface NoticesPayload {
  notices: NoticeSettings;
}

export type ModelsConfigData = Record<string, unknown>;

export type SubagentProfileInput = Omit<SubagentProfile, "scope" | "filePath">;

/** The four pi-backed preferences: read/write under pi, inert defaults + refusal under omp. */
export interface PreferenceSettings<TPayload> {
  readonly capabilities: InertSettingsCapabilities;
  /** Set when writing is unavailable so routes can refuse before HTTP validation, as they did before. */
  readonly unsupportedWrite?: SettingsRefusal;
  read(): Promise<TPayload>;
  write(input: unknown): Promise<TPayload>;
}

export interface SkillsSettings {
  readonly capabilities: SkillsCapabilities;
  list(input: { cwd: string }): Promise<Omit<SkillsResponse, "capabilities">>;
  content(input: { cwd: string; filePath: string; document: string | null }): Promise<SkillContentResponse>;
  setModelInvocation(input: {
    cwd?: string;
    filePath?: string;
    filePaths?: string[];
    disableModelInvocation: boolean;
  }): Promise<{ results?: SkillToggleResult[]; success?: true }>;
  install(input: { package: string; scope?: unknown; cwd?: string }): Promise<{ success: true; output: string }>;
  update(input: { cwd: string; package: string; scope: SkillInstallScope }): Promise<{
    success: true;
    skill?: SkillInfo;
    output: string;
  }>;
  checkUpdates(input: { cwd: string; package?: string; scope?: SkillInstallScope }): Promise<{
    updates: SkillUpdateResult[];
  }>;
}

export interface PluginsActionInput {
  action?: unknown;
  source?: unknown;
  scope?: unknown;
  packages?: unknown;
  path?: unknown;
  cwd?: unknown;
}

export interface PluginsSettings {
  readonly capabilities: PluginsCapabilities;
  list(input: { cwd: string }): Promise<Omit<PluginsResponse, "capabilities">>;
  act(input: PluginsActionInput): Promise<Omit<PluginsResponse, "capabilities"> | Omit<PluginsBulkResponse, "capabilities">>;
  checkUpdates(input: { cwd?: unknown; source?: unknown; scope?: unknown }): Promise<{ updates: PluginUpdateResult[] }>;
}

export interface SubagentsSettings {
  readonly capabilities: SubagentsCapabilities;
  /** Set when the settings switch is read-only, so the route can refuse before reading the body. */
  readonly settingsWriteRefusal?: SettingsRefusal;
  readSettings(): Promise<Omit<SubagentSettingsResponse, "capabilities">>;
  writeSettings(input: unknown): Promise<Omit<SubagentSettingsResponse, "capabilities">>;
  listProfiles(input: { cwd: unknown }): Promise<SubagentProfilesResponse>;
  saveProfile(input: { cwd: unknown; scope: unknown; profile: SubagentProfileInput }): Promise<{ profile: SubagentProfile }>;
  setProfileDisabled(input: {
    cwd: unknown;
    scope: unknown;
    name: string;
    enabled: boolean;
  }): Promise<{ profile: SubagentProfile }>;
  deleteProfile(input: { cwd: unknown; scope: unknown; name: string }): Promise<{ ok: true }>;
}

export interface ModelsSettings {
  readonly capabilities: ModelsCapabilities;
  /** Set when models.json is read-only, so the route can refuse before parsing the body. */
  readonly configWriteRefusal?: SettingsRefusal;
  listModels(input: { cwd: string; scopeAll: boolean }): Promise<ModelsData>;
  readConfig(): Promise<ModelsConfigData>;
  writeConfig(input: unknown): Promise<{ success: true }>;
}

export interface TrustSettings {
  readonly capabilities: TrustCapabilities;
  read(input: { cwd: string | null }): Promise<Omit<ProjectTrustResponse, "capabilities">>;
  write(input: { cwd: unknown }): Promise<ProjectTrustStatus>;
}

export interface SettingsAdapters {
  skills: SkillsSettings;
  plugins: PluginsSettings;
  subagents: SubagentsSettings;
  models: ModelsSettings;
  queueModes: PreferenceSettings<QueueModesPayload>;
  notices: PreferenceSettings<NoticesPayload>;
  toolSettings: PreferenceSettings<ToolSettingsResponse>;
  httpProxy: PreferenceSettings<HttpProxySettingsResponse>;
  trust: TrustSettings;
}

export type SettingsResource = keyof SettingsAdapters;
