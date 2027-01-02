/**
 * The model list the page shows on the omp runtime (docs/agents/omp-runtime.md).
 *
 * `GET /api/models` answers from pi's own SDK catalog: model definitions, provider credentials and
 * the `enabledModels` scope, all resolved inside this process (lib/models-cache.ts). omp keeps the
 * same information in its own config and answers it per child: `get_available_models` names the
 * models this runtime can switch to, `get_state` names the model it starts on, and each model
 * carries its own thinking efforts. The route's omp branch therefore reads omp's catalog from one
 * throwaway child and projects it onto omp-web's `ModelsData`; the selector above that shape is
 * unchanged.
 *
 * That child is started with `--no-session` (omp: "Don't save session (ephemeral)"): a model list
 * is a config read, and a page fetching it must not leave a session behind.
 */
import type { ModelsData } from "../models-cache";
import { OmpTransport, type OmpSpawn } from "./transport";
import type { ModelInfo, SessionState } from "./wire";

/** omp's own catalog, as its `get_available_models` and `get_state` answer it. */
export interface OmpCatalog {
  models: ModelInfo[];
  state?: SessionState;
}

export interface OmpCatalogProbeOptions {
  cwd: string;
  binary?: string;
  agentDir?: string;
  env?: Record<string, string | undefined>;
  readyTimeoutMs?: number;
  spawnImpl?: OmpSpawn;
  /** A ready transport, for tests. */
  transport?: Pick<OmpTransport, "start" | "send" | "close">;
}

/** Read one throwaway omp child's catalog and end it; a child that cannot answer leaves nothing running. */
export async function probeOmpCatalog(options: OmpCatalogProbeOptions): Promise<OmpCatalog> {
  const transport = options.transport ?? new OmpTransport({
    cwd: options.cwd,
    ...(options.binary ? { binary: options.binary } : {}),
    ...(options.agentDir ? { agentDir: options.agentDir } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.readyTimeoutMs !== undefined ? { readyTimeoutMs: options.readyTimeoutMs } : {}),
    ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
    args: ["--no-session"],
  });
  try {
    await transport.start();
    const models = await transport.send("get_available_models") as ModelInfo[];
    const state = await transport.send("get_state") as SessionState;
    return { models: Array.isArray(models) ? models : [], ...(state ? { state } : {}) };
  } finally {
    try {
      await transport.close();
    } catch {
      // A child this far gone is what the caller is already reporting; never mask that reason.
    }
  }
}

/**
 * omp-web's model list, built from omp's. The fields pi resolves from its own settings have no omp
 * counterpart: the `enabledModels` scope is off (`isScoped: false`) and no level is saved in pi's
 * settings for omp to read (`savedDefaultThinkingLevel: null`); the selector's star writes those
 * settings, so it is pi-only (docs/agents/omp-runtime.md). omp's own order is kept.
 */
export function ompModelsData(catalog: OmpCatalog): ModelsData {
  const models: Record<string, string> = {};
  const thinkingLevels: Record<string, string[]> = {};
  const modelList = catalog.models.map((model) => {
    const key = `${model.provider}:${model.id}`;
    models[key] = model.name;
    thinkingLevels[key] = ompModelThinkingLevels(model);
    return {
      id: model.id,
      name: model.name,
      provider: model.provider,
      // omp's ModelInfo carries no provider display name; the id is what the selector can label with.
      providerName: model.provider,
      ...(model.input?.length ? { input: model.input } : {}),
    };
  });
  const current = catalog.state?.model;
  const first = modelList[0];
  const defaultModel = current
    ? { provider: current.provider, modelId: current.id }
    : first
      ? { provider: first.provider, modelId: first.id }
      : null;
  const level = catalog.state?.thinkingLevel;
  return {
    models,
    modelList,
    defaultModel,
    // `inherit` defers to a higher-level selector; nothing is chosen until omp's config chooses.
    defaultThinkingLevel: level === undefined || level === "inherit" ? null : level,
    savedDefaultThinkingLevel: null,
    thinkingLevels,
    thinkingLevelMaps: {},
    thinkingLevelPins: {},
    isScoped: false,
  };
}

/** The levels omp's selector offers this model: its own efforts, always with `off`, each once. */
export function ompModelThinkingLevels(model: ModelInfo): string[] {
  return [...new Set(["off", ...(model.thinking?.efforts ?? [])])];
}
