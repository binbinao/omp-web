import { getAgentDir, type SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import {
  ContextWindowError,
  normalizeContextWindowOverrides,
} from "../model-context";
import { checkImageMaxBytes, ImageMaxBytesError } from "../model-image-limits";
import { checkProviderEntries, ProviderEntryError } from "../model-provider-check";
import { createSettingsManagerForCwd, getModelRuntimeForCwd } from "../model-runtime";
import { orderSelectorModels, resolveVisibleModels, selectInitialModelScope } from "../model-scope";
import {
  checkSamplingParams,
  SamplingParamsError,
} from "../model-sampling-params";
import {
  loadModelsWithCache,
  withModelRuntimeError,
  type ModelsData,
} from "../models-cache";
import {
  ModelsConfigReadError,
  readModelsConfig,
  writeModelsConfig,
} from "../models-config-store";
import { ompModelsData, probeOmpCatalog } from "../omp-rpc/omp-catalog";
import { ompRuntimeSettings } from "../omp-rpc/omp-runtime";
import {
  providerDisplayNames,
  withDeferredProviderModels,
} from "../deferred-provider-models";
import { SettingsRefusal, type ModelsConfigData, type ModelsSettings } from "./types";

async function loadPiModels(cwd: string, scopeAll = false): Promise<ModelsData> {
  const nameMap = new Map<string, string>();
  let modelList: { id: string; name: string; provider: string; providerName: string }[] = [];
  let defaultModel: { provider: string; modelId: string } | null = null;
  const thinkingLevels: Record<string, string[]> = {};
  const thinkingLevelMaps: Record<string, Record<string, string | null>> = {};

  const agentDir = getAgentDir();
  // Gate untrusted project extensions and settings before picking or building
  // a ModelRuntime (`createSettingsManagerForCwd`, `getModelRuntimeForCwd`).
  const settings: SettingsManager = createSettingsManagerForCwd(cwd, agentDir);
  const modelRuntime = await getModelRuntimeForCwd(cwd, settings, agentDir);
  const modelError = modelRuntime.getError();
  const providerNames = providerDisplayNames(modelRuntime);
  // `enabledModels` supports globs and fuzzy patterns, so resolve it the same
  // way the CLI does instead of comparing pattern strings literally (#307).
  const scope = await resolveVisibleModels(
    withDeferredProviderModels(modelRuntime),
    scopeAll ? undefined : settings.getEnabledModels(),
  );
  const { visible, thinkingLevelPins, warnings } = scope;
  modelList = orderSelectorModels(scope).map((m) => ({
    id: m.id,
    name: m.name,
    provider: m.provider,
    // The selector groups by provider id, but labels the group with its display
    // name; models.json providers get theirs from `name` too.
    providerName: providerNames.get(m.provider) ?? m.provider,
    input: m.input,
  }));
  for (const m of visible) {
    const key = `${m.provider}:${m.id}`;
    nameMap.set(key, m.name);
    thinkingLevels[key] = getSupportedThinkingLevels(m);
    if (m.thinkingLevelMap) thinkingLevelMaps[key] = m.thinkingLevelMap;
  }

  const defaultProvider = settings.getDefaultProvider();
  const defaultModelId = settings.getDefaultModel();
  const initial = selectInitialModelScope(scope, {
    ...(defaultProvider && defaultModelId
      ? { defaultModel: { provider: defaultProvider, modelId: defaultModelId } }
      : {}),
  });
  if (initial.model) {
    defaultModel = { provider: initial.model.provider, modelId: initial.model.id };
  }
  const defaultThinkingLevel = initial.thinkingLevel
    ?? (initial.model
      ? settings.getModelThinkingLevel(initial.model.provider, initial.model.id)
      : undefined)
    ?? settings.getDefaultThinkingLevel()
    ?? null;

  return withModelRuntimeError(
    {
      models: Object.fromEntries(nameMap),
      modelList,
      defaultModel,
      defaultThinkingLevel,
      savedDefaultThinkingLevel: settings.getDefaultThinkingLevel() ?? null,
      thinkingLevels,
      thinkingLevelMaps,
      thinkingLevelPins,
      ...(warnings.length > 0 ? { modelScopeWarnings: warnings } : {}),
      isScoped: scopeAll ? false : scope.scopedModels.length > 0,
    },
    modelError,
  );
}

/**
 * The model list for the omp runtime: a throwaway child reads omp's own catalog and ends, saving no
 * session, and `ompModelsData()` projects it onto the shape above (lib/omp-rpc/omp-catalog.ts).
 */
async function loadOmpModels(cwd: string): Promise<ModelsData> {
  return ompModelsData(await probeOmpCatalog({ cwd, ...ompRuntimeSettings() }));
}

function readModelsConfigOrRefusal(): ModelsConfigData {
  try {
    return readModelsConfig();
  } catch (error) {
    if (error instanceof ModelsConfigReadError) {
      throw new SettingsRefusal(error.message, 422);
    }
    throw new SettingsRefusal(String(error), 500);
  }
}

function writeModelsConfigOrRefusal(input: unknown): { success: true } {
  try {
    const body = input as Record<string, unknown>;
    const config = normalizeContextWindowOverrides(body);
    checkProviderEntries(config);
    checkImageMaxBytes(config);
    checkSamplingParams(config);
    writeModelsConfig(config);
    return { success: true };
  } catch (error) {
    if (
      error instanceof ContextWindowError
      || error instanceof ProviderEntryError
      || error instanceof ImageMaxBytesError
      || error instanceof SamplingParamsError
    ) {
      throw new SettingsRefusal(error.message, 400);
    }
    if (error instanceof ModelsConfigReadError) {
      throw new SettingsRefusal(error.message, 409);
    }
    throw new SettingsRefusal(String(error), 500);
  }
}

export function createPiModelsSettings(): ModelsSettings {
  return {
    capabilities: { configWrite: true },
    listModels(input) {
      const cacheKey = input.scopeAll ? `${input.cwd}#all` : input.cwd;
      return loadModelsWithCache(cacheKey, () => loadPiModels(input.cwd, input.scopeAll));
    },
    async readConfig() {
      return readModelsConfigOrRefusal();
    },
    async writeConfig(input) {
      return writeModelsConfigOrRefusal(input);
    },
  };
}

export interface OmpModelsDeps {
  loadModels?: (cwd: string) => Promise<ModelsData>;
}

export function createOmpModelsSettings(deps: OmpModelsDeps = {}): ModelsSettings {
  const loadModels = deps.loadModels ?? loadOmpModels;
  const configWriteRefusal = new SettingsRefusal(
    "Models are configured by omp itself; this editor writes pi's models.json only",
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
      return { providers: {} };
    },
    async writeConfig() {
      throw configWriteRefusal;
    },
  };
}
