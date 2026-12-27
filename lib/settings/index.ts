import type { HttpProxySettingsResponse, ToolSettingsResponse } from "../api-types";
import { ompRuntimeEnabled, settingsAgentDir } from "../omp-rpc/omp-runtime";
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
  const omp = ompRuntimeEnabled();
  // Adapter selection is a runtime registry: static imports would pull every backend
  // (including rpc-manager and the pi plugin/package manager) into every settings route.
  switch (resource) {
    case "skills": {
      const { createOmpSkillsSettings, createPiSkillsSettings } = await import("./skills");
      return omp ? createOmpSkillsSettings() : createPiSkillsSettings();
    }
    case "plugins": {
      const { createOmpPluginsSettings, createPiPluginsSettings } = await import("./plugins");
      return omp ? createOmpPluginsSettings() : createPiPluginsSettings();
    }
    case "subagents": {
      const { createOmpSubagentsSettings, createPiSubagentsSettings } = await import("./subagents");
      return omp ? createOmpSubagentsSettings({ agentDir: settingsAgentDir() }) : createPiSubagentsSettings();
    }
    case "models": {
      const { createOmpModelsSettings, createPiModelsSettings } = await import("./models");
      return omp ? createOmpModelsSettings() : createPiModelsSettings();
    }
    case "queueModes": {
      const { createOmpQueueModesSettings, createPiQueueModesSettings } = await import("./preferences");
      return omp ? createOmpQueueModesSettings() : createPiQueueModesSettings();
    }
    case "notices": {
      const { createOmpNoticesSettings, createPiNoticesSettings } = await import("./preferences");
      return omp ? createOmpNoticesSettings() : createPiNoticesSettings();
    }
    case "toolSettings": {
      const { createOmpToolSettings, createPiToolSettings } = await import("./preferences");
      return omp ? createOmpToolSettings() : createPiToolSettings();
    }
    case "httpProxy": {
      const { createOmpHttpProxySettings, createPiHttpProxySettings } = await import("./preferences");
      return omp ? createOmpHttpProxySettings() : createPiHttpProxySettings();
    }
    case "trust": {
      const { createOmpTrustSettings, createPiTrustSettings } = await import("./trust");
      return omp ? createOmpTrustSettings() : createPiTrustSettings();
    }
  }
}
