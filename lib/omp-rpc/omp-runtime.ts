/**
 * Environment overrides and directory resolution for the omp RPC runtime
 * (docs/adr/0010-omp-rpc-runtime.md, docs/adr/0012-omp-only-runtime.md).
 */
import { expandTilde, ompAgentDirOverride, resolveOmpAgentDir } from "./paths";

export type AgentRuntimeKind = "pi" | "omp";

/** The omp executable to spawn, when it is not the `omp` found on PATH (see lib/omp-rpc/transport.ts). */
export const OMP_BINARY_ENV = "PI_WEB_OMP_BINARY";
/** omp's state directory (`PI_CODING_AGENT_DIR`); omp's own default stands when unset. */
export const OMP_AGENT_DIR_ENV = "PI_WEB_OMP_AGENT_DIR";

/**
 * The agent directory the settings routes read and write (MCP, subagent
 * profiles). Honors `PI_WEB_OMP_AGENT_DIR` first, then the directory
 * `resolveOmpAgentDir()` derives, as the session transport does.
 */
export function settingsAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  return ompAgentDirOverride(env) ?? resolveOmpAgentDir(env);
}

export interface OmpRuntimeSettings {
  binary?: string;
  agentDir?: string;
}

/** The omp overrides the environment asks for; empty when it names none. */
export function ompRuntimeSettings(env: NodeJS.ProcessEnv = process.env): OmpRuntimeSettings {
  const rawBinary = (env[OMP_BINARY_ENV] ?? "").trim();
  const binary = rawBinary ? expandTilde(rawBinary) : undefined;
  const agentDir = ompAgentDirOverride(env);
  return {
    ...(binary ? { binary } : {}),
    ...(agentDir ? { agentDir } : {}),
  };
}