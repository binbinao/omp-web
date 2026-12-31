import type { HttpProxySettingsResponse, ToolSettingsResponse } from "../api-types";
import { settingsAgentDir } from "../omp-rpc/omp-runtime";
import type {
  ModelsSettings,
  NoticesPayload,
  PluginsSettings,
  PreferenceSettings,
  QueueModesPayload,
  SettingsAdapters,
  SettingsResource,
  SkillsSettings,
  SubagentsSettings,
  TrustSettings,
} from "./types";

export function getSettingsAdapter(resource: "skills"): Promise<SkillsSettings>;
export function getSettingsAdapter(resource: "plugins"): Promise<PluginsSettings>;
export function getSettingsAdapter(resource: "subagents"): Promise<SubagentsSettings>;
export function getSettingsAdapter(resource: "models"): Promise<ModelsSettings>;
export function getSettingsAdapter(resource: "queueModes"): Promise<PreferenceSettings<QueueModesPayload>>;
export function getSettingsAdapter(resource: "notices"): Promise<PreferenceSettings<NoticesPayload>>;
export function getSettingsAdapter(resource: "toolSettings"): Promise<PreferenceSettings<ToolSettingsResponse>>;
export function getSettingsAdapter(resource: "httpProxy"): Promise<PreferenceSettings<HttpProxySettingsResponse>>;
export function getSettingsAdapter(resource: "trust"): Promise<TrustSettings>;
export async function getSettingsAdapter(resource: SettingsResource): Promise<SettingsAdapters[SettingsResource]> {
  switch (resource) {
    case "skills": {
      const { createOmpSkillsSettings } = await import("./skills");
      return createOmpSkillsSettings();
    }
    case "plugins": {
      const { createOmpPluginsSettings } = await import("./plugins");
      return createOmpPluginsSettings();
    }
    case "subagents": {
      const { createOmpSubagentsSettings } = await import("./subagents");
      return createOmpSubagentsSettings({ agentDir: settingsAgentDir() });
    }
    case "models": {
      const { createOmpModelsSettings } = await import("./models");
      return createOmpModelsSettings();
    }
    case "queueModes": {
      const { createOmpQueueModesSettings } = await import("./preferences");
      return createOmpQueueModesSettings();
    }
    case "notices": {
      const { createOmpNoticesSettings } = await import("./preferences");
      return createOmpNoticesSettings();
    }
    case "toolSettings": {
      const { createOmpToolSettings } = await import("./preferences");
      return createOmpToolSettings();
    }
    case "httpProxy": {
      const { createOmpHttpProxySettings } = await import("./preferences");
      return createOmpHttpProxySettings();
    }
    case "trust": {
      const { createOmpTrustSettings } = await import("./trust");
      return createOmpTrustSettings();
    }
  }
}
