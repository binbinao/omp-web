// Projections from the omp child process state onto the shapes the pi-web page reads.
//
// The page speaks pi-web JSON: `get_state` answers with a fixed field set, session stats
// with pi-web stats, and commands with slash command entries. Everything omp returns
// differently is translated here, in one place, so the page and its routes stay untouched.
import type { BashResultLike, ContextUsage as PiContextUsage, SessionStatsInfo, ToolInfo } from "../pi-types";
import type { ContextUsage, SessionState, SessionStats } from "./wire";

export interface ExtensionStatusItem {
  key: string;
  text: string;
}

export interface ExtensionWidgetItem {
  key: string;
  lines: string[];
  placement: "aboveEditor" | "belowEditor";
}

/** What the page reads from `get_state` (see `runGetState` in the pi-web wrapper). */
export interface AgentStateResponse {
  sessionId: string;
  sessionFile: string;
  isStreaming: boolean;
  isPromptRunning: boolean;
  isBashRunning: boolean;
  isCompacting: boolean;
  autoCompactionEnabled: boolean;
  autoRetryEnabled: boolean;
  model?: { id: string; provider: string };
  messageCount: number;
  pendingMessageCount: number;
  queuedMessages: { steering: string[]; followUp: string[] };
  contextUsage: PiContextUsage | null;
  totalActiveMs: number;
  systemPrompt: string;
  thinkingLevel: string;
  extensionStatuses: ExtensionStatusItem[];
  extensionWidgets: ExtensionWidgetItem[];
  extensionFooter: string[] | null;
  extensionHeader: string[] | null;
}

/** State omp keeps outside its RPC snapshot: replay counts, extension displays, switches. */
export interface OmpStateExtras {
  autoRetryEnabled?: boolean;
  messageCount?: number;
  totalActiveMs?: number;
  extensionStatuses?: ExtensionStatusItem[];
  extensionWidgets?: ExtensionWidgetItem[];
  extensionFooter?: string[] | null;
  extensionHeader?: string[] | null;
}

export function projectContextUsage(usage: ContextUsage): PiContextUsage {
  return { percent: usage.percent ?? null, contextWindow: usage.contextWindow ?? 0, tokens: usage.tokens ?? null };
}

/** omp hands the prompt over as lines; the page shows one block of text. */
export function joinSystemPrompt(prompt: string[] | string | undefined | null): string {
  if (Array.isArray(prompt)) return prompt.join("\n\n");
  return typeof prompt === "string" ? prompt : "";
}

/**
 * `get_state`. Two fields have no omp counterpart and are approximated, never invented:
 * `isPromptRunning` follows the streaming run, because omp reports no prompt handler count,
 * and `isBashRunning` follows `hasPendingAsyncWork`, the only outstanding-work flag it has.
 * `autoRetryEnabled` and `totalActiveMs` live outside the omp snapshot and come from extras.
 */
export function projectSessionState(state: SessionState, extras: OmpStateExtras = {}): AgentStateResponse {
  return {
    sessionId: state.sessionId,
    sessionFile: state.sessionFile ?? "",
    isStreaming: state.isStreaming === true,
    isPromptRunning: state.isStreaming === true,
    isBashRunning: state.hasPendingAsyncWork === true,
    isCompacting: state.isCompacting === true,
    autoCompactionEnabled: state.autoCompactionEnabled === true,
    autoRetryEnabled: extras.autoRetryEnabled === true,
    model: state.model ? { id: state.model.id, provider: state.model.provider } : undefined,
    messageCount: extras.messageCount ?? state.messageCount ?? 0,
    pendingMessageCount: state.queuedMessageCount ?? 0,
    queuedMessages: {
      steering: Array.from(state.queuedMessages?.steering ?? []),
      followUp: Array.from(state.queuedMessages?.followUp ?? []),
    },
    contextUsage: state.contextUsage ? projectContextUsage(state.contextUsage) : null,
    totalActiveMs: extras.totalActiveMs ?? 0,
    systemPrompt: joinSystemPrompt(state.systemPrompt),
    thinkingLevel: state.thinkingLevel ?? "off",
    extensionStatuses: extras.extensionStatuses ?? [],
    extensionWidgets: extras.extensionWidgets ?? [],
    extensionFooter: extras.extensionFooter ?? null,
    extensionHeader: extras.extensionHeader ?? null,
  };
}

export interface OmpStatsExtras {
  /** The session name lives in omp state, not in its stats. */
  sessionName?: string;
  totalActiveMs?: number;
}

/** `get_session_stats`: pi-web stats carry no reasoning count, so one is dropped here. */
export function projectSessionStats(stats: SessionStats, extras: OmpStatsExtras = {}): SessionStatsInfo {
  const tokens = stats.tokens;
  const input = tokens?.input ?? 0;
  const output = tokens?.output ?? 0;
  const cacheRead = tokens?.cacheRead ?? 0;
  const cacheWrite = tokens?.cacheWrite ?? 0;
  const total = tokens?.total || input + output + cacheRead + cacheWrite;
  return {
    sessionFile: stats.sessionFile,
    sessionId: stats.sessionId,
    ...(extras.sessionName ? { sessionName: extras.sessionName } : {}),
    ...(stats.contextUsage ? { contextUsage: projectContextUsage(stats.contextUsage) } : {}),
    ...(extras.totalActiveMs === undefined ? {} : { totalActiveMs: extras.totalActiveMs }),
    userMessages: stats.userMessages ?? 0,
    assistantMessages: stats.assistantMessages ?? 0,
    toolCalls: stats.toolCalls ?? 0,
    toolResults: stats.toolResults ?? 0,
    totalMessages: stats.totalMessages ?? 0,
    tokens: { input, output, cacheRead, cacheWrite, total },
    cost: stats.cost ?? 0,
  };
}

export type PiSlashCommandSource = "extension" | "prompt" | "skill";

export interface OmpSlashCommand {
  name: string;
  description?: string;
  source?: string;
}

export interface PiSlashCommandInfo {
  name: string;
  description?: string;
  source: PiSlashCommandSource;
  sourceInfo: { path: string; source: string; scope: "user" | "project" | "temporary"; origin: "package" | "top-level" };
}

/**
 * omp command sources onto the three the page groups by. `builtin: null` drops them: the
 * page lists its own built-ins (compact, name, clone, ...) and would otherwise show each twice.
 */
export const OMP_COMMAND_SOURCE_MAP: Record<string, PiSlashCommandSource | null> = {
  builtin: null,
  extension: "extension",
  skill: "skill",
  custom: "prompt",
  file: "prompt",
  mcp_prompt: "prompt",
};

/** An unknown or absent source is a prompt template, which is the page default group. */
function commandSource(source: string | undefined): PiSlashCommandSource | null {
  if (source === undefined || !Object.prototype.hasOwnProperty.call(OMP_COMMAND_SOURCE_MAP, source)) return "prompt";
  return OMP_COMMAND_SOURCE_MAP[source];
}

export function projectAvailableCommands(commands: readonly OmpSlashCommand[] | null | undefined): { commands: PiSlashCommandInfo[] } {
  const mapped: PiSlashCommandInfo[] = [];
  for (const command of commands ?? []) {
    const source = commandSource(command.source);
    if (source === null) continue;
    mapped.push({
      name: command.name,
      ...(command.description === undefined ? {} : { description: command.description }),
      source,
      // omp names no file for a command; the page reads the path for the MCP owner only.
      sourceInfo: { path: "omp:" + command.name, source: "omp", scope: "user", origin: "top-level" },
    });
  }
  return { commands: mapped };
}

/** `get_tools` from `get_state`: omp dumps the tool declarations with their JSON schemas. */
export function projectTools(state: Pick<SessionState, "dumpTools">): ToolInfo[] {
  return (state.dumpTools ?? []).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

/** `get_last_assistant_text` answers with an object, not a bare string. */
export function projectLastAssistantText(text: unknown): { text: string } {
  return { text: typeof text === "string" ? text : "" };
}

/** `abort` gives the composer back what it cleared, and null when nothing was queued. */
export function projectAbortQueue(
  result: { steering?: string[]; followUp?: string[] } | null | undefined,
): { steering: string[]; followUp: string[] } | null {
  const steering = result?.steering ?? [];
  const followUp = result?.followUp ?? [];
  if (steering.length === 0 && followUp.length === 0) return null;
  return { steering: Array.from(steering), followUp: Array.from(followUp) };
}

/** `bash`: omp reports artifacts instead of a spilled-output path, so one is left out. */
export function projectBashResult(result: {
  output?: string;
  exitCode?: number;
  cancelled?: boolean;
  truncated?: boolean;
} | null | undefined): BashResultLike {
  return {
    output: result?.output ?? "",
    exitCode: result?.exitCode,
    cancelled: result?.cancelled === true,
    truncated: result?.truncated === true,
  };
}