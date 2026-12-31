import path from "node:path";
import { loadModelsWithCache, type ModelsData } from "../models-cache";
import { ompModelsData, probeOmpCatalog } from "../omp-rpc/omp-catalog";
import { ompRuntimeSettings, settingsAgentDir } from "../omp-rpc/omp-runtime";
import { SettingsRefusal, type ModelsSettings } from "./types";

/**
 * The model list for the omp runtime: a throwaway child reads omp's own catalog and ends, saving no
 * session, and `ompModelsData()` projects it onto the shape above (lib/omp-rpc/omp-catalog.ts).
 */
async function loadOmpModels(cwd: string): Promise<ModelsData> {
  return ompModelsData(await probeOmpCatalog({ cwd, ...ompRuntimeSettings() }));
}

export interface OmpModelsDeps {
  agentDir?: string;
  loadModels?: (cwd: string) => Promise<ModelsData>;
}

export function createOmpModelsSettings(deps: OmpModelsDeps = {}): ModelsSettings {
  const loadModels = deps.loadModels ?? loadOmpModels;
  const agentDir = deps.agentDir ?? settingsAgentDir();
  const modelsPath = path.join(agentDir, "models.yml");
  const configWriteRefusal = new SettingsRefusal(
    "Models are configured by omp itself in models.yml",
    409,
    "omp-runtime",
  );
  return {
    capabilities: { configWrite: false },
    configWriteRefusal,
    listModels(input) {
      const cacheKey = input.scopeAll ? `${input.cwd}#all` : input.cwd;
      return loadModelsWithCache(cacheKey, () => loadModels(input.cwd));
    },
    async readConfig() {
      return { providers: {}, modelsPath };
    },
    async writeConfig() {
      throw configWriteRefusal;
    },
  };
}
