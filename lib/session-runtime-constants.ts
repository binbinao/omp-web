/**
 * Session lifecycle timeouts, command rules, and shared start options used by
 * `lib/rpc-manager.ts` and the debug panel.
 */

import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

function resolveTimeoutMs(
  envName: string,
  rawValue: string | undefined,
  defaultMs: number,
  defaultLabel: string,
  allowZero: boolean,
): number {
  if (rawValue !== undefined && rawValue.trim() !== "") {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && (allowZero ? parsed >= 0 : parsed > 0) && parsed <= 2_147_483_647) {
      return parsed;
    }
    console.warn(`[omp-web] invalid ${envName} "${rawValue}", falling back to ${defaultLabel}`);
  }
  return defaultMs;
}

const DEFAULT_SESSION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Resolves the OMP_WEB_IDLE_TIMEOUT_MS environment variable into a session idle
 * timeout in milliseconds. An unset/blank value returns the 10-minute default,
 * `0` disables idle shutdown, and positive values up to Node's timer limit
 * (2147483647 ms) are used as-is. Invalid or out-of-range values fall back to
 * the default with a console warning.
 * @param rawValue Value to parse; defaults to the environment variable.
 */
export function resolveSessionIdleTimeoutMs(
  rawValue: string | undefined = process.env.OMP_WEB_IDLE_TIMEOUT_MS,
): number {
  return resolveTimeoutMs("OMP_WEB_IDLE_TIMEOUT_MS", rawValue, DEFAULT_SESSION_IDLE_TIMEOUT_MS, "10 minutes", true);
}

/** Resolved once: the debug panel reads it rather than resolving the variable again, which warns. */
export const SESSION_IDLE_TIMEOUT_MS = resolveSessionIdleTimeoutMs();

const DEFAULT_SESSION_SHUTDOWN_DEADLINE_MS = 5_000;

/**
 * Resolves the OMP_WEB_SHUTDOWN_DEADLINE_MS environment variable into the time
 * a session gets to finish shutting down before disposal proceeds. An
 * unset/blank value returns the 5-second default, and positive values up to
 * Node's timer limit (2147483647 ms) are used as-is. `0`, invalid and
 * out-of-range values fall back to the default with a console warning.
 * @param rawValue Value to parse; defaults to the environment variable.
 */
export function resolveSessionShutdownDeadlineMs(
  rawValue: string | undefined = process.env.OMP_WEB_SHUTDOWN_DEADLINE_MS,
): number {
  return resolveTimeoutMs("OMP_WEB_SHUTDOWN_DEADLINE_MS", rawValue, DEFAULT_SESSION_SHUTDOWN_DEADLINE_MS, "5 seconds", false);
}

export const SESSION_SHUTDOWN_DEADLINE_MS = resolveSessionShutdownDeadlineMs();

export const SDK_DEFAULT_THINKING_LEVEL: ThinkingLevel = "medium";

const READ_ONLY_COMMANDS = new Set([
  "get_commands",
  "get_argument_completions",
  "get_state",
  "get_session_stats",
  "get_last_assistant_text",
  "get_tools",
  "extension_ui_response",
  "extension_ui_input",
  "extension_ui_resize",
  "extension_footer_resize",
  "custom_ui_result",
  "custom_ui_message",
]);

/**
 * True for a command that only reads or answers the page: it appends nothing to the session
 * file and branches from nothing.
 */
export function isReadOnlyCommand(type: string): boolean {
  return READ_ONLY_COMMANDS.has(type);
}

export interface RpcSessionStartOptions {
  toolNames?: string[];
  initialModel?: { provider: string; modelId: string };
  allowInitialModelFallback?: boolean;
  thinkingLevel?: ThinkingLevel;
}
