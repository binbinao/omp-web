/**
 * The browser-command boundary: omp-web's `POST /api/agent/{id}` commands translated into omp RPC
 * calls.
 *
 * omp-web's browser contract is fixed (ADR 0010): the commands in lib/agent-session-wrapper.ts keep
 * their names, parameters and result shapes, and this module says what each one becomes on the omp
 * side. A command omp has no counterpart for is refused the way omp-web refuses an unknown one, so a
 * client sees the same 400 and the same message.
 *
 * The result shapes that are not omp's own (get_state's projection, session stats, the command list)
 * are built by the session layer; the plan only names which projection applies.
 */
import { refusal } from "../errors";
import type { Effort, ExtensionUiResponse, ImageContent, RpcHostReply, ThinkingLevel } from "./wire";

/** One `POST /api/agent/{id}` body, as the browser sends it. */
export interface BrowserCommand {
  type: string;
  [key: string]: unknown;
}

/** Result shapes the session layer builds, rather than omp's own. */
export type OmpProjection =
  | "session-state"
  | "session-stats"
  | "commands"
  | "last-assistant-text"
  | "abort-queue"
  | "get-tools";

/** omp's effort names: pi's thinking levels without `off` (lib/thinking-levels.ts). */
const OMP_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * A browser thinking level as omp names it, or undefined when neither runtime knows the value. pi
 * and omp picked the same effort names, so this is the check plus the two levels only one of them
 * has: `auto` belongs to the browser's selector and never reaches a command, `inherit` to omp's
 * config, and neither is a level a user picks.
 */
export function ompThinkingLevel(value: unknown): ThinkingLevel | undefined {
  if (value === "off") return "off";
  return typeof value === "string" && (OMP_EFFORTS as readonly string[]).includes(value)
    ? (value as Effort)
    : undefined;
}

export type OmpCommandPlan =
  | { kind: "rpc"; command: string; params?: Record<string, unknown>; projection?: OmpProjection }
  | { kind: "control"; frame: ExtensionUiResponse | RpcHostReply }
  | { kind: "unsupported"; reason: string };

/**
 * omp-web command -> omp command, for the commands that map one to one. Commands left out are
 * either handled here with their own translation (prompt, abort, state) or unsupported, which
 * `planBrowserCommand` decides.
 */
export const OMP_COMMAND_MAP: Record<string, string> = {
  prompt: "prompt",
  steer: "steer",
  follow_up: "follow_up",
  abort: "abort_and_restore_queue",
  get_state: "get_state",
  set_model: "set_model",
  fork: "fork",
  fork_branch: "branch",
  navigate_tree: "navigate_tree",
  set_thinking_level: "set_thinking_level",
  compact: "compact",
  set_session_name: "set_session_name",
  get_session_stats: "get_session_stats",
  get_last_assistant_text: "get_last_assistant_text",
  set_auto_compaction: "set_auto_compaction",
  get_commands: "get_available_commands",
  set_auto_retry: "set_auto_retry",
  bash: "bash",
  abort_bash: "abort_bash",
};

/** Commands omp-web has that omp does not, with why, as it is told to a client. */
export const OMP_UNSUPPORTED_COMMANDS: Record<string, string> = {
  clone: "omp has no session clone; use fork",
  get_argument_completions: "omp exposes ghost-text prediction, not argument completion",
  set_tools: "tools are chosen when a session is created",
  reload: "omp reloads its own configuration",
  clear_queue: "omp removes queued messages one at a time",
  abort_compaction: "omp has no compaction abort",
  extension_ui_resize: "omp extension UI has no frame size",
  extension_footer_resize: "omp extension UI has no footer size",
  custom_ui_result: "omp has no custom UI host",
  custom_ui_message: "omp has no custom UI host",
};

function requireString(command: BrowserCommand, field: string): string {
  const value = command[field];
  if (typeof value !== "string") throw refusal(field + " must be a string", 400);
  return value;
}

function optionalString(command: BrowserCommand, field: string): string | undefined {
  const value = command[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw refusal(field + " must be a string", 400);
  return value;
}

function requireBoolean(command: BrowserCommand, field: string): boolean {
  const value = command[field];
  if (typeof value !== "boolean") throw refusal(field + " must be a boolean", 400);
  return value;
}

/** The images a command carries, checked to omp's ImageContent shape. */
function optionalImages(value: unknown): ImageContent[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw refusal("images must be an array", 400);
  for (const image of value) {
    const candidate = image as { type?: unknown; data?: unknown; mimeType?: unknown } | null;
    if (
      !candidate
      || typeof candidate !== "object"
      || candidate.type !== "image"
      || typeof candidate.data !== "string"
      || typeof candidate.mimeType !== "string"
    ) {
      throw refusal("images must be of the form {type: 'image', data, mimeType}", 400);
    }
  }
  return value as ImageContent[];
}

/** omp-web's streaming behaviour on a mid-run prompt; omp uses the same two words. */
function optionalStreamingBehavior(value: unknown): "steer" | "followUp" | undefined {
  if (value === undefined) return undefined;
  if (value !== "steer" && value !== "followUp") {
    throw refusal("streamingBehavior must be 'steer' or 'followUp'", 400);
  }
  return value;
}

/** A prompt, steer or follow-up, whose parameters are the same field names here and there. */
function messagePlan(command: BrowserCommand, ompCommand: string): OmpCommandPlan {
  const params: Record<string, unknown> = { message: requireString(command, "message") };
  const images = optionalImages(command.images);
  if (images && images.length) params.images = images;
  return { kind: "rpc", command: ompCommand, params };
}

/**
 * An extension UI answer, in omp's control-frame shape. omp-web sends the SDK's own response
 * object (`{id, value}`, `{id, confirmed}`, `{id, cancelled, timedOut}` or `{id, answers}`);
 * omp reads the same fields off a control frame.
 */
function extensionUiResponseFrame(command: BrowserCommand): ExtensionUiResponse | RpcHostReply {
  const id = requireString(command, "id");
  // omp reads the same fields off a control frame, so this is a wire frame with omp-web's answer.
  const frame: Record<string, unknown> = { type: "extension_ui_response", id };
  if (typeof command.value === "string") frame.value = command.value;
  if (typeof command.confirmed === "boolean") frame.confirmed = command.confirmed;
  if (command.cancelled === true) {
    frame.cancelled = true;
    if (typeof command.timedOut === "boolean") frame.timedOut = command.timedOut;
  }
  if (Array.isArray(command.answers)) frame.answers = command.answers;
  const answered = "value" in frame || "confirmed" in frame || "cancelled" in frame || "answers" in frame;
  if (!answered) throw refusal("extension_ui_response needs value, confirmed, cancelled or answers", 400);
  return frame as ExtensionUiResponse | RpcHostReply;
}

/** What omp should be asked for one browser command, or why it cannot be. */
export function planBrowserCommand(command: BrowserCommand): OmpCommandPlan {
  if (!command || typeof command.type !== "string") throw refusal("Unsupported command: undefined", 400);
  switch (command.type) {
  case "prompt":
  case "steer":
  case "follow_up": {
    const plan = messagePlan(command, OMP_COMMAND_MAP[command.type]);
    if (command.type === "prompt" && plan.kind === "rpc") {
      const behavior = optionalStreamingBehavior(command.streamingBehavior);
      if (behavior) plan.params = { ...(plan.params ?? {}), streamingBehavior: behavior };
    }
    return plan;
  }

  // Stop: omp's own stop restores what was queued, which is what omp-web returns to its composer.
  case "abort":
    return { kind: "rpc", command: "abort_and_restore_queue", projection: "abort-queue" };

  case "get_state":
    return { kind: "rpc", command: "get_state", projection: "session-state" };

  case "set_model":
    return {
      kind: "rpc",
      command: "set_model",
      params: { provider: requireString(command, "provider"), modelId: requireString(command, "modelId") },
    };

  case "fork": {
    const entryId = optionalString(command, "entryId");
    return { kind: "rpc", command: "fork", ...(entryId ? { params: { entryId } } : {}) };
  }

  case "fork_branch":
    return { kind: "rpc", command: "branch", params: { entryId: requireString(command, "entryId") } };

  case "navigate_tree":
    return { kind: "rpc", command: "navigate_tree", params: { entryId: requireString(command, "targetId") } };

  case "set_thinking_level": {
    const level = ompThinkingLevel(requireString(command, "level"));
    if (!level) throw refusal(`Invalid thinking level: ${String(command.level)}`, 400);
    return { kind: "rpc", command: "set_thinking_level", params: { level } };
  }

  case "compact": {
    const instructions = optionalString(command, "customInstructions");
    return { kind: "rpc", command: "compact", ...(instructions ? { params: { customInstructions: instructions } } : {}) };
  }

  case "set_session_name": {
    const name = requireString(command, "name").trim();
    if (!name) throw refusal("Session name cannot be empty", 400);
    return { kind: "rpc", command: "set_session_name", params: { name } };
  }

  case "get_session_stats":
    return { kind: "rpc", command: "get_session_stats", projection: "session-stats" };

  case "get_last_assistant_text":
    return { kind: "rpc", command: "get_last_assistant_text", projection: "last-assistant-text" };

  case "set_auto_compaction":
    return { kind: "rpc", command: "set_auto_compaction", params: { enabled: requireBoolean(command, "enabled") } };

  case "set_auto_retry":
    return { kind: "rpc", command: "set_auto_retry", params: { enabled: requireBoolean(command, "enabled") } };

  case "get_tools":
    return { kind: "rpc", command: "get_state", projection: "get-tools" };

  case "get_commands":
    return { kind: "rpc", command: "get_available_commands", projection: "commands" };

  case "bash": {
    const params: Record<string, unknown> = { command: requireString(command, "command") };
    // omp-web's second flag is what the CLI's `!` commands use; omp advertises support for it in
    // its ready frame (supportsBashExcludeFromContext).
    if (typeof command.excludeFromContext === "boolean" && command.excludeFromContext) {
      params.excludeFromContext = true;
    }
    return { kind: "rpc", command: "bash", params };
  }

  case "abort_bash":
    return { kind: "rpc", command: "abort_bash" };

  case "extension_ui_response":
    return { kind: "control", frame: extensionUiResponseFrame(command) };

  case "extension_ui_input":
    return {
      kind: "control",
      frame: { type: "extension_ui_response", id: requireString(command, "id"), value: requireString(command, "data") },
    };

  default:
    return { kind: "unsupported", reason: OMP_UNSUPPORTED_COMMANDS[command.type] ?? "no omp counterpart" };
  }
}

/** The refusal a route answers an unsupported command with, as omp-web's wrapper would. */
export function unsupportedCommandError(type: string): Error {
  return refusal("Unsupported command: " + type, 400);
}

/** Whether omp's answer to this command arrives as a `prompt_result` frame, not a response. */
export function isPromptCommand(plan: OmpCommandPlan): boolean {
  return plan.kind === "rpc" && (plan.command === "prompt" || plan.command === "abort_and_prompt");
}
