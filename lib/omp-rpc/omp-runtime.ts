/**
 * Which runtime a session runs on (docs/adr/0010-omp-rpc-runtime.md).
 *
 * pi-web's own runtime is the pi SDK's `AgentSession`, built inside this process
 * (lib/agent-session-wrapper.ts). With `PI_WEB_AGENT_RUNTIME=omp` the same server drives an
 * `omp --mode rpc` child instead: the routes, the SSE stream and the session registry are
 * unchanged, and `startRpcSession()` picks a different wrapper.
 *
 * The environment is read at every session start, not at import: a running dev server can be
 * pointed at the other runtime without a rebuild, and tests can flip it per request.
 */
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { expandTilde, ompAgentDirOverride, resolveOmpAgentDir } from "./paths";

export type AgentRuntimeKind = "pi" | "omp";

/** `pi` (trimmed, any case) falls back to pi's in-process runtime; anything else uses omp's RPC runtime. */
export const AGENT_RUNTIME_ENV = "PI_WEB_AGENT_RUNTIME";
/** The omp executable to spawn, when it is not the `omp` found on PATH (see lib/omp-rpc/transport.ts). */
export const OMP_BINARY_ENV = "PI_WEB_OMP_BINARY";
/** omp's state directory (`PI_CODING_AGENT_DIR`); omp's own default stands when unset. */
export const OMP_AGENT_DIR_ENV = "PI_WEB_OMP_AGENT_DIR";

export function resolveAgentRuntimeKind(env: NodeJS.ProcessEnv = process.env): AgentRuntimeKind {
  return (env[AGENT_RUNTIME_ENV] ?? "").trim().toLowerCase() === "pi" ? "pi" : "omp";
}

export function ompRuntimeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveAgentRuntimeKind(env) === "omp";
}

/**
 * The agent directory the settings routes read and write (MCP, subagent
 * profiles): omp's own under the omp runtime, pi's otherwise. The omp side
 * honors `PI_WEB_OMP_AGENT_DIR` first, then the directory
 * `resolveOmpAgentDir()` derives, as the session transport does.
 */
export function settingsAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  return ompRuntimeEnabled(env) ? (ompAgentDirOverride(env) ?? resolveOmpAgentDir(env)) : getAgentDir();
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