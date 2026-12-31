import { settingsAgentDir } from "../omp-rpc/omp-runtime";
import type {
  ModelsSettings,
  PluginsSettings,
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
    case "trust": {
      const { createOmpTrustSettings } = await import("./trust");
      return createOmpTrustSettings();
    }
  }
}
