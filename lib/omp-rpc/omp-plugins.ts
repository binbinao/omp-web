import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  PluginDiagnostic,
  PluginPackageInfo,
  PluginResourceCounts,
  PluginStandaloneExtensionInfo,
  PluginsResponse,
} from "../api-types";
import { runOmpCli, firstOmpError } from "./cli";
import { ompAgentDirOverride, resolveOmpAgentDir, resolveOmpConfigRoot } from "./paths";

const emptyCounts = (): PluginResourceCounts => ({ extensions: 0, skills: 0, prompts: 0, themes: 0 });

interface OmpNpmPlugin {
  name: string;
  version?: string;
  path?: string;
  enabled?: boolean;
}

interface OmpMarketplacePlugin {
  id: string;
  scope?: string;
  entries?: { installPath?: string; version?: string }[];
}

interface OmpPluginList {
  npm?: OmpNpmPlugin[];
  marketplace?: OmpMarketplacePlugin[];
}

interface OmpDoctorEntry {
  status?: string;
  message?: string;
}

interface OmpLockFile {
  plugins?: Record<string, { version?: string; enabled?: boolean }>;
}

/** The plugin name without the `@owner` suffix ("deck-skills@ppt-skills" → "deck-skills"). */
function pluginName(id: string): string {
  const at = id.indexOf("@");
  return at > 0 ? id.slice(0, at) : id;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** omp's own enabled flags: the marketplace entries of `plugin list` carry none. */
function lockFile(env: NodeJS.ProcessEnv): OmpLockFile {
  try {
    const parsed = JSON.parse(readFileSync(join(resolveOmpConfigRoot(env), "plugins", "omp-plugins.lock.json"), "utf8"));
    return typeof parsed === "object" && parsed !== null ? (parsed as OmpLockFile) : {};
  } catch {
    return {};
  }
}

/**
 * The Plugins panel's data under the omp runtime: what `omp plugin list`
 * reports, the enabled flags from its lock file, the doctor's diagnostics, and
 * the auto-discovered top-level extensions listed read-only (omp loads those
 * itself; the panel's path-pattern toggle does not apply).
 */
export async function readOmpPlugins(env: NodeJS.ProcessEnv = process.env): Promise<PluginsResponse> {
  const listed = await runOmpCli(["plugin", "list", "--json"], env);
  const list: OmpPluginList = listed.code === 0 ? ((safeJson(listed.stdout) as OmpPluginList) ?? {}) : {};
  const lock = lockFile(env);
  const packages: PluginPackageInfo[] = [];
  const diagnostics: PluginDiagnostic[] = [];
  if (listed.code !== 0) {
    diagnostics.push({ type: "error", message: `omp plugin list failed: ${firstOmpError(listed)}` });
  }

  for (const plugin of list.npm ?? []) {
    const enabled = plugin.enabled !== false;
    packages.push({
      source: plugin.name,
      scope: "global",
      canCheckForUpdates: false,
      filtered: false,
      disabled: !enabled,
      installedPath: plugin.path,
      packageName: plugin.name,
      version: plugin.version,
      counts: emptyCounts(),
      resources: [],
      status: enabled ? "loaded" : "disabled",
    });
  }
  for (const plugin of list.marketplace ?? []) {
    const enabled = lock.plugins?.[pluginName(plugin.id)]?.enabled !== false;
    packages.push({
      source: plugin.id,
      scope: "global",
      canCheckForUpdates: false,
      filtered: false,
      disabled: !enabled,
      installedPath: plugin.entries?.[0]?.installPath,
      packageName: pluginName(plugin.id),
      version: plugin.entries?.[0]?.version,
      counts: emptyCounts(),
      resources: [],
      status: enabled ? "loaded" : "disabled",
    });
  }

  const doctor = await runOmpCli(["plugin", "doctor", "--json"], env);
  if (doctor.code === 0) {
    const entries = safeJson(doctor.stdout);
    if (Array.isArray(entries)) {
      for (const entry of entries as OmpDoctorEntry[]) {
        if (entry.status === "ok" || !entry.message) continue;
        diagnostics.push({ type: entry.status === "error" ? "error" : "warning", message: entry.message });
      }
    }
  }

  const extensionsDir = join(ompAgentDirOverride(env) ?? resolveOmpAgentDir(env), "extensions");
  const standaloneExtensions: PluginStandaloneExtensionInfo[] = [];
  if (existsSync(extensionsDir)) {
    for (const entry of readdirSync(extensionsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      standaloneExtensions.push({
        kind: "extension",
        name: entry.name.replace(/\.[^.]*$/, ""),
        path: join(extensionsDir, entry.name),
        relativePath: entry.name,
        scope: "global",
        enabled: true,
      });
    }
  }

  return { packages, standaloneExtensions, totals: emptyCounts(), diagnostics, projectResourcesLoaded: true, runtime: "omp" };
}

export type OmpPluginAction = "install" | "remove" | "update" | "enable" | "disable";

/**
 * One plugin action through omp's own CLI. `enable`/`disable` take the name
 * without the marketplace `@owner` suffix, as the CLI resolves them; the
 * other actions take the source as the panel lists it.
 */
export async function runOmpPluginAction(
  action: OmpPluginAction,
  source: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; error: string }> {
  const args: string[] = [];
  let timeoutMs = 120_000;
  switch (action) {
    case "install":
      args.push("plugin", "install", source!);
      timeoutMs = 300_000;
      break;
    case "remove":
      args.push("plugin", "uninstall", source!);
      break;
    case "update":
      args.push("plugin", "upgrade", ...(source ? [source] : []));
      timeoutMs = 300_000;
      break;
    case "enable":
    case "disable": {
      const name = pluginName(source!);
      args.push("plugin", action, name);
      break;
    }
    default:
      // Never spawn a bare omp with no subcommand: its interactive TUI would
      // sit there until the timeout. The route whitelists actions before this.
      throw new Error(`unsupported omp plugin action: ${String(action)}`);
  }
  const result = await runOmpCli(args, env, timeoutMs);
  return { code: result.code, error: result.code === 0 ? "" : firstOmpError(result) };
}
