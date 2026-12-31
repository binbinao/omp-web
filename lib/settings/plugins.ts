import { toPluginScope } from "@/lib/plugin-updates";
import type {
  PluginScope,
  PluginsBulkResponse,
  PluginsResponse,
  PluginToggleResult,
} from "@/lib/api-types";
import { readOmpPlugins, runOmpPluginAction, type OmpPluginAction } from "@/lib/omp-rpc/omp-plugins";
import { SettingsRefusal, type PluginsActionInput, type PluginsSettings } from "./types";

function keyFor(source: string, scope: PluginScope): string {
  return `${scope}\0${source}`;
}

function readPackageList(value: unknown): { source: string; scope: PluginScope }[] | null {
  if (!Array.isArray(value)) return null;
  const packages = new Map<string, { source: string; scope: PluginScope }>();
  for (const item of value) {
    const source = typeof item?.source === "string" ? item.source.trim() : "";
    if (!source) return null;
    const scope = toPluginScope(item.scope);
    packages.set(keyFor(source, scope), { source, scope });
  }
  return [...packages.values()];
}

async function ompPluginAct(
  body: PluginsActionInput,
  deps: { readPlugins: typeof readOmpPlugins; runAction: typeof runOmpPluginAction },
): Promise<Omit<PluginsResponse, "capabilities"> | Omit<PluginsBulkResponse, "capabilities">> {
  if (!body.action) throw new SettingsRefusal("action required", 400);
  // Only omp's own verbs reach its CLI; anything else (pi-only or unknown)
  // is refused here, never handed to omp as a bare command.
  const ompActions: Record<string, true> = { install: true, remove: true, update: true, enable: true, disable: true };
  if (typeof body.action !== "string" || !ompActions[body.action]) {
    throw new SettingsRefusal(`unsupported action: ${String(body.action)}`, 400);
  }
  const action = body.action as OmpPluginAction;
  if (body.scope !== undefined && body.scope !== null && toPluginScope(body.scope) === "project") {
    throw new SettingsRefusal("omp plugins are global: it has no project scope", 400);
  }
  if (body.packages !== undefined) {
    if (action !== "enable" && action !== "disable") {
      throw new SettingsRefusal("packages is only supported by enable and disable", 400);
    }
    const packages = readPackageList(body.packages);
    if (!packages) throw new SettingsRefusal("packages must be a list of { source, scope }", 400);
    const results: PluginToggleResult[] = [];
    for (const pkg of packages) {
      const { error } = await deps.runAction(action, pkg.source);
      results.push({ source: pkg.source, scope: pkg.scope, ...(error ? { error } : {}) });
    }
    return { ...(await deps.readPlugins()), results } satisfies PluginsBulkResponse;
  }
  const source = typeof body.source === "string" ? body.source.trim() : "";
  if (action !== "update" && !source) throw new SettingsRefusal("source required", 400);
  const { code, error } = await deps.runAction(action, source || undefined);
  if (code !== 0) {
    const status = action === "remove" && /not installed/i.test(error) ? 404 : 400;
    throw new SettingsRefusal(error, status);
  }
  return deps.readPlugins();
}

export interface OmpPluginsDeps {
  readPlugins?: typeof readOmpPlugins;
  runAction?: typeof runOmpPluginAction;
}

export function createOmpPluginsSettings(deps: OmpPluginsDeps = {}): PluginsSettings {
  const read = deps.readPlugins ?? readOmpPlugins;
  const runAction = deps.runAction ?? runOmpPluginAction;
  return {
    capabilities: { write: true, projectScope: false },
    async list() {
      return read();
    },
    act(input) {
      return ompPluginAct(input, { readPlugins: read, runAction });
    },
    async checkUpdates() {
      return { updates: [] };
    },
  };
}
