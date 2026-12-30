/**
 * Wire types for Oh My Pi's RPC mode (`omp --mode rpc`).
 *
 * omp speaks newline-delimited JSON over stdin/stdout; it is not JSON-RPC 2.0.
 * A command frame is `{ type, id?, ...params }` and is answered by a `response`
 * frame carrying the same `id`; `prompt` and `abort_and_prompt` also end with a
 * `prompt_result` frame. Every other frame the server writes is either an
 * unsolicited notification or a request for the host to answer.
 *
 * Hand-written port of omp's generated wire schema (`src/modes/rpc/wire/*` at
 * `@oh-my-pi/pi-coding-agent` 19.8.14). Transcript shapes belong to
 * pi-ai/pi-agent-core and grow between releases, so message records stay open:
 * check the discriminator (`role`, `type`) and pass other keys through.
 */

/** Maximum UTF-8 size of one newline-delimited frame, including the newline. */
export const MAX_RPC_FRAME_BYTES = 1024 * 1024;
/** Maximum UTF-8 size of one logical frame reassembled by protocol v2. */
export const MAX_RPC_REASSEMBLED_BYTES = 64 * 1024 * 1024;
/** Byte size of one `rpc_chunk` payload before base64 encoding. */
export const RPC_CHUNK_PAYLOAD_BYTES = 256 * 1024;

export type RpcProtocolVersion = 1 | 2;

interface JsonRecord {
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Transport frames
// ---------------------------------------------------------------------------

/** First frame after startup; the transport fields are absent on v1-only servers. */
export interface ReadyFrame extends JsonRecord {
  type: 'ready';
  protocolVersion?: number;
  supportedProtocolVersions?: number[];
  maxFrameBytes?: number;
  maxReassembledFrameBytes?: number;
}

/** One piece of a logical frame that was too large for the transport (protocol v2). */
export interface RpcChunkFrame extends JsonRecord {
  type: 'rpc_chunk';
  chunkId: string;
  index: number;
  count: number;
  byteLength: number;
  data: string;
}

export interface RpcResponseFrame extends JsonRecord {
  type: 'response';
  id?: string;
  command: string;
  success: boolean;
  data?: unknown;
  error?: string;
  code?: string;
}

export interface PromptError {
  message: string;
  provider?: string;
  model?: string;
  httpStatus?: number;
  /** Transient: resubmitting later may succeed (omp's own retries are exhausted). */
  retryable: boolean;
  /** `cost_cap`: the session reached `session.maxCost` and omp sent no next request. */
  code?: 'cost_cap';
}

export type PromptStatus = 'completed' | 'aborted' | 'error';

/** Terminal outcome of one accepted `prompt` / `abort_and_prompt`, keyed by request `id`. */
export interface PromptResultFrame extends JsonRecord {
  type: 'prompt_result';
  id?: string;
  agentInvoked: boolean;
  status: PromptStatus;
  error?: PromptError;
  /** `false` means a `session_settled` frame follows once background work drains. */
  sessionSettled: boolean;
}

export interface SessionSettledFrame extends JsonRecord {
  type: 'session_settled';
}

export interface AvailableSlashCommand {
  name: string;
  aliases?: string[];
  description?: string;
  input?: { hint?: string };
  subcommands?: { name: string; description?: string; usage?: string }[];
  source: 'builtin' | 'skill' | 'extension' | 'custom' | 'mcp_prompt' | 'file';
}

/** Slash-command catalog; pushed at startup and whenever the metadata changes. */
export interface AvailableCommandsUpdateFrame extends JsonRecord {
  type: 'available_commands_update';
  commands: AvailableSlashCommand[];
}

/** Output of a builtin slash command. */
export interface CommandOutputFrame extends JsonRecord {
  type: 'command_output';
  text: string;
}

export interface SessionInfoUpdateFrame extends JsonRecord {
  type: 'session_info_update';
  title?: string;
  sessionId: string;
}

export interface ConfigUpdateFrame extends JsonRecord {
  type: 'config_update';
  model?: ModelInfo;
  thinkingLevel?: ThinkingLevel;
}

export interface ExtensionErrorFrame extends JsonRecord {
  type: 'extension_error';
  extensionPath: string;
  event: string;
  error: string;
}

/** An event could not fit within the transport limits and was dropped. */
export interface RpcFrameErrorFrame extends JsonRecord {
  type: 'rpc_frame_error';
  originalType?: string;
  error: string;
}

export interface NoticeFrame extends JsonRecord {
  type: 'notice';
  level: 'info' | 'warning' | 'error';
  message: string;
  source?: string;
}

export interface QueueUpdateFrame extends JsonRecord {
  type: 'queue_update';
  steering: string[];
  followUp: string[];
  liveSteered?: number;
}

export type SubagentSubscriptionLevel = 'off' | 'progress' | 'events';
export type SubagentLifecycleStatus = 'started' | 'completed' | 'failed' | 'aborted';
export type AgentSource = 'bundled' | 'user' | 'project';
export type SubagentStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted';

export interface SubagentLifecyclePayload {
  id: string;
  agent: string;
  agentSource: AgentSource;
  description?: string;
  status: SubagentLifecycleStatus;
  sessionFile?: string;
  parentToolCallId?: string;
  index: number;
  /** The subagent runs as a detached background job. */
  detached?: boolean;
}

export interface SubagentLifecycleFrame extends JsonRecord {
  type: 'subagent_lifecycle';
  payload: SubagentLifecyclePayload;
}

export interface SubagentProgressPayload {
  index: number;
  agent: string;
  agentSource: AgentSource;
  task: string;
  parentToolCallId?: string;
  assignment?: string;
  progress: JsonRecord;
  sessionFile?: string;
  detached?: boolean;
}

export interface SubagentProgressFrame extends JsonRecord {
  type: 'subagent_progress';
  payload: SubagentProgressPayload;
}

export interface SubagentEventFrame extends JsonRecord {
  type: 'subagent_event';
  payload: { id: string; event: RpcAgentEvent };
}

export interface SubagentSnapshot {
  id: string;
  index: number;
  agent: string;
  agentSource: AgentSource;
  description?: string;
  status: SubagentStatus;
  task?: string;
  assignment?: string;
  sessionFile?: string;
  lastUpdate: number;
  progress?: JsonRecord;
  parentToolCallId?: string;
}

// ---------------------------------------------------------------------------
// Session events (forwarded per `set_event_filter`)
// ---------------------------------------------------------------------------

/** Every session event type the server can forward. */
export const RPC_AGENT_EVENT_TYPES = [
  'agent_start',
  'agent_end',
  'turn_start',
  'turn_end',
  'message_start',
  'message_update',
  'message_end',
  'tool_execution_start',
  'tool_execution_update',
  'tool_stream_update',
  'tool_execution_end',
  'auto_compaction_start',
  'auto_compaction_end',
  'manual_compaction_start',
  'manual_compaction_end',
  'auto_retry_start',
  'auto_retry_end',
  'cache_warming_start',
  'cache_warming_end',
  'retry_fallback_applied',
  'retry_fallback_succeeded',
  'model_changed',
  'config_warnings_changed',
  'advisor_cost_changed',
  'advisor_yielded',
  'ttsr_triggered',
  'todo_reminder',
  'todo_auto_clear',
  'irc_message',
  'notice',
  'thinking_level_changed',
  'goal_updated',
  'queue_update',
] as const;

export type RpcAgentEventType = (typeof RPC_AGENT_EVENT_TYPES)[number];

/**
 * One forwarded session event. Payloads are owned by omp's agent core; the
 * fields named here are the ones the adapter reads, and the rest pass through.
 */
export interface RpcAgentEvent extends JsonRecord {
  type: RpcAgentEventType;
  message?: AgentMessage;
  messageId?: string;
  assistantMessageEvent?: AssistantMessageEvent;
  messages?: AgentMessage[];
  /** Present when `agent_end.messages` was compacted: the full message count. */
  messageCount?: number;
  willContinue?: boolean;
  isTerminal?: boolean;
  toolCallId?: string;
  toolName?: string;
  args?: JsonRecord;
  intent?: string;
  partialResult?: unknown;
  result?: unknown;
  isError?: boolean;
  thinkingLevel?: ThinkingLevel;
  model?: ModelInfo;
}

// ---------------------------------------------------------------------------
// Extension UI sub-protocol (server -> host, answered by the host)
// ---------------------------------------------------------------------------

export type NotifyType = 'info' | 'warning' | 'error';
export type WidgetPlacement = 'aboveEditor' | 'belowEditor';

export interface AskOption {
  label: string;
  description?: string;
  preview?: string;
}

export interface AskQuestion {
  id: string;
  question: string;
  header?: string;
  options: AskOption[];
  multi?: boolean;
  /** Index into `options` of the recommended choice. */
  recommended?: number;
}

export interface ExtensionUiRequestBase extends JsonRecord {
  type: 'extension_ui_request';
  id: string;
  method:
    | 'select'
    | 'confirm'
    | 'input'
    | 'editor'
    | 'ask'
    | 'cancel'
    | 'notify'
    | 'setStatus'
    | 'setWidget'
    | 'setTitle'
    | 'set_editor_text'
    | 'open_url';
}

export type ExtensionUiRequest = ExtensionUiRequestBase & {
  title?: string;
  options?: string[];
  optionDetails?: { description?: string }[];
  message?: string;
  placeholder?: string;
  secret?: boolean;
  prefill?: string;
  promptStyle?: boolean;
  questions?: AskQuestion[];
  targetId?: string;
  notifyType?: NotifyType;
  statusKey?: string;
  statusText?: string;
  widgetKey?: string;
  widgetLines?: string[];
  widgetPlacement?: WidgetPlacement;
  text?: string;
  url?: string;
  launchUrl?: string;
  instructions?: string;
  timeout?: number;
};

export interface AskAnswer {
  id: string;
  selectedOptions: string[];
  customInput?: string;
}

/** Host replies, discriminated by their payload key. */
export type ExtensionUiResponse =
  | { type: 'extension_ui_response'; id: string; value: string }
  | { type: 'extension_ui_response'; id: string; confirmed: boolean }
  | { type: 'extension_ui_response'; id: string; cancelled: true; timedOut?: boolean }
  | { type: 'extension_ui_response'; id: string; answers: AskAnswer[] };

// ---------------------------------------------------------------------------
// Host tool / URI sub-protocol (server calls back into the host)
// ---------------------------------------------------------------------------

export type HostUriOperation = 'read' | 'write';
export type ToolLoadMode = 'essential' | 'discoverable';

export interface HostToolDefinition {
  name: string;
  label?: string;
  description: string;
  parameters: JsonRecord;
  hidden?: boolean;
  loadMode?: ToolLoadMode;
  readsSkillUris?: boolean;
}

export interface HostUriSchemeDefinition {
  scheme: string;
  description?: string;
  writable?: boolean;
  immutable?: boolean;
}

export type RpcHostRequest =
  | { type: 'host_tool_call'; id: string; toolCallId: string; toolName: string; arguments: JsonRecord }
  | { type: 'host_tool_cancel'; id: string; targetId: string }
  | { type: 'host_uri_request'; id: string; operation: HostUriOperation; url: string; content?: string }
  | { type: 'host_uri_cancel'; id: string; targetId: string };

export interface HostToolResultPayload {
  content: UserContent[];
  details?: unknown;
  isError?: boolean;
  useless?: boolean;
  providerMetadata?: JsonRecord;
}

export type RpcHostReply =
  | { type: 'host_tool_update'; id: string; partialResult: HostToolResultPayload }
  | { type: 'host_tool_result'; id: string; result: HostToolResultPayload; isError?: boolean }
  | {
      type: 'host_uri_result';
      id: string;
      content?: string;
      contentType?: 'text/markdown' | 'application/json' | 'text/plain';
      notes?: string[];
      immutable?: boolean;
      isError?: boolean;
      error?: string;
    };

// ---------------------------------------------------------------------------
// Transcript content and messages
// ---------------------------------------------------------------------------

export interface TextContent { type: 'text'; text: string; textSignature?: string }
export interface ThinkingContent {
  type: 'thinking';
  thinking: string;
  thinkingSignature?: string;
  itemId?: string;
  /** Prose the model addressed to the user but returned as thinking; show it as answer text. */
  narration?: boolean;
}
export interface ImageContent {
  type: 'image';
  data: string;
  mimeType: string;
  detail?: 'auto' | 'low' | 'high' | 'original';
  url?: string;
  providerFile?: JsonRecord;
}
export interface ToolCall {
  type: 'toolCall';
  id: string;
  name: string;
  arguments: JsonRecord;
  thoughtSignature?: string;
  intent?: string;
  rawBlock?: string;
  customWireName?: string;
  providerMetadata?: JsonRecord;
}
export type UserContent = TextContent | ImageContent;
export type MessageContent = string | UserContent[];
export type AssistantContent =
  | TextContent
  | ThinkingContent
  | { type: 'redactedThinking'; data: string }
  | { type: 'fallback'; from: JsonRecord; to: JsonRecord }
  | { type: 'anthropicServerTool'; block: JsonRecord }
  | ImageContent
  | ToolCall;

export interface UsageCost { input: number; output: number; cacheRead: number; cacheWrite: number; total: number }

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  contextTokens?: number;
  premiumRequests?: number;
  reasoningTokens?: number;
  orchestration?: JsonRecord;
  cttl?: JsonRecord;
  server?: JsonRecord;
  credits?: JsonRecord;
  cost: UsageCost;
}

export type StopReason = 'stop' | 'length' | 'toolUse' | 'error' | 'aborted';

export interface UserMessage {
  role: 'user';
  content: MessageContent;
  synthetic?: boolean;
  steering?: boolean;
  liveSteered?: boolean;
  timestamp: number;
}

export interface AssistantMessage {
  role: 'assistant';
  content: AssistantContent[];
  api: string;
  provider: string;
  model: string;
  usage: Usage;
  stopReason: StopReason;
  errorMessage?: string;
  errorStatus?: number;
  timestamp: number;
  duration?: number;
  ttft?: number;
  completedAt?: number;
}

export interface ToolResultMessage {
  role: 'toolResult';
  toolCallId: string;
  toolName: string;
  content: UserContent[];
  details?: unknown;
  isError: boolean;
  useless?: boolean;
  timestamp: number;
}

export interface BashExecutionMessage {
  role: 'bashExecution';
  command: string;
  output: string;
  exitCode?: number;
  cancelled: boolean;
  truncated: boolean;
  images?: ImageContent[];
  meta?: JsonRecord;
  timestamp: number;
}

export interface CustomMessage {
  role: 'custom';
  customType: string;
  content: MessageContent;
  display: boolean;
  details?: unknown;
  timestamp: number;
}

/**
 * A transcript message, discriminated by `role`. Records are open, so a
 * message written by a newer omp may carry roles this union does not name.
 */
export type AgentMessage =
  | UserMessage
  | AssistantMessage
  | ToolResultMessage
  | BashExecutionMessage
  | CustomMessage
  | (JsonRecord & { role: string });

export interface AssistantMessageEventBase extends JsonRecord {
  type: string;
  contentIndex?: number;
  partial?: AssistantMessage;
}

export type AssistantMessageEvent =
  | (AssistantMessageEventBase & { type: 'start' })
  | (AssistantMessageEventBase & { type: 'text_start' })
  | (AssistantMessageEventBase & { type: 'text_delta'; delta: string })
  | (AssistantMessageEventBase & { type: 'text_end'; content: string })
  | (AssistantMessageEventBase & { type: 'thinking_start' })
  | (AssistantMessageEventBase & { type: 'thinking_delta'; delta: string })
  | (AssistantMessageEventBase & { type: 'thinking_end'; content: string })
  | (AssistantMessageEventBase & { type: 'image_end'; content: ImageContent })
  | (AssistantMessageEventBase & { type: 'toolcall_start' })
  | (AssistantMessageEventBase & { type: 'toolcall_delta'; delta: string })
  | (AssistantMessageEventBase & { type: 'toolcall_end'; toolCall: ToolCall })
  | (AssistantMessageEventBase & { type: 'done'; reason: 'stop' | 'length' | 'toolUse'; message: AssistantMessage })
  | (AssistantMessageEventBase & { type: 'error'; reason: 'aborted' | 'error'; error: AssistantMessage });

// ---------------------------------------------------------------------------
// Models and thinking
// ---------------------------------------------------------------------------

export type Effort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** Thinking selector; `inherit` defers to a higher-level selector. */
export type ThinkingLevel = 'inherit' | 'off' | Effort;
/** User-configured thinking selector, including automatic selection. */
export type ConfiguredThinkingLevel = 'auto' | ThinkingLevel;

export interface ModelCost { input: number; output: number; cacheRead: number; cacheWrite: number }

export interface ThinkingConfig {
  mode: string;
  efforts: Effort[];
  defaultLevel?: Effort;
  effortMap?: Record<string, string>;
  supportsDisplay?: boolean;
  prefixBinding?: boolean;
  effortRouting?: Record<string, string>;
  effortBudgets?: Record<string, number>;
  suppressWhenOff?: boolean;
  requiresEffort?: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  api: string;
  provider: string;
  baseUrl: string;
  reasoning: boolean;
  /** Accepted input modalities, e.g. `text`, `image`. */
  input: string[];
  cost: ModelCost;
  contextWindow?: number | null;
  maxTokens?: number | null;
  headers?: Record<string, string>;
  premiumMultiplier?: number;
  preferWebsockets?: boolean;
  contextPromotionTarget?: string;
  priority?: number;
  thinking?: ThinkingConfig;
  compat?: JsonRecord;
}

// ---------------------------------------------------------------------------
// Session state and command results
// ---------------------------------------------------------------------------

export type QueueMode = 'all' | 'one-at-a-time';
export type InterruptMode = 'immediate' | 'wait';
export type StreamingBehavior = 'steer' | 'followUp';
export type QueuedMessageQueue = 'steering' | 'followUp';
export type CacheWarmingMode = 'off' | 'streaming' | 'idle';

export interface TodoItem {
  content: string;
  status: 'pending' | 'in_progress' | 'completed' | 'abandoned' | 'blocked';
  blocker?: string;
  details?: string;
  notes?: string[];
}

export interface TodoPhase { name: string; tasks: TodoItem[] }

export interface ContextUsage { tokens: number; contextWindow: number; percent: number }

export interface QueuedMessagesState { steering: string[]; followUp: string[]; liveSteered?: number }

export interface SessionState {
  model?: ModelInfo;
  thinkingLevel?: ThinkingLevel;
  isStreaming: boolean;
  isCompacting: boolean;
  steeringMode: QueueMode;
  followUpMode: QueueMode;
  interruptMode: InterruptMode;
  sessionFile?: string;
  sessionId: string;
  sessionName?: string;
  autoCompactionEnabled: boolean;
  fastModeEnabled: boolean;
  fastModeActive: boolean;
  slowModeSupported: boolean;
  slowModeEnabled: boolean;
  slowModeScope?: 'session' | 'global';
  usageLimit?: JsonRecord;
  tokensPerSecond: number | null;
  messageCount: number;
  queuedMessageCount: number;
  /** Background jobs or deliveries can still inject a follow-up and wake the session. */
  hasPendingAsyncWork: boolean;
  /** Idle with nothing queued or pending; same predicate as `session_settled`. */
  isSettled: boolean;
  queuedMessages: QueuedMessagesState;
  todoPhases: TodoPhase[];
  systemPrompt: string[];
  dumpTools: { name: string; description: string; parameters?: unknown; examples?: unknown[] }[];
  contextUsage?: ContextUsage;
  goal: JsonRecord | null;
}

export interface BashResult {
  output: string;
  exitCode?: number;
  cancelled: boolean;
  timedOut?: boolean;
  truncated: boolean;
  totalLines: number;
  totalBytes: number;
  outputLines: number;
  outputBytes: number;
  artifactId?: string;
  artifactElidedBytes?: number;
  artifactError?: JsonRecord;
  workingDir?: string;
  images?: ImageContent[];
}

export interface SessionStats {
  sessionFile?: string;
  sessionId: string;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  toolResults: number;
  totalMessages: number;
  tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number; total: number };
  premiumRequests: number;
  cost: number;
  credits?: { cost: number; committedCost: number; acuCost: number };
  routedModels?: Record<string, number>;
  editRejections?: Record<string, number>;
  contextUsage?: ContextUsage;
}

export interface MessagesPage {
  messages: AgentMessage[];
  totalMessages: number;
  /** Opaque cursor for the next page; absent on the last page. */
  nextCursor?: string;
}

/** `open_session`: `resumed` is false when a fresh session was started. */
export interface OpenSessionResult {
  cancelled: boolean;
  resumed: boolean;
  sessionId: string;
  sessionFile?: string;
}

export interface SessionEntries { entries: JsonRecord[]; leafId: string | null }
export interface SessionTree { tree: JsonRecord[]; leafId: string | null }
/** `navigate_tree` outcome. */
export interface NavigateTreeResult {
  cancelled: boolean;
  aborted?: boolean;
  /** The target was a user message: its text, for the editor. */
  editorText?: string;
}
export interface BranchResult { text: string; cancelled: boolean }
export interface BranchMessage { entryId: string; text: string }
export interface HandoffResult { savedPath?: string }
export interface CancellationResult { cancelled: boolean }
export interface CompactionResult {
  summary: string;
  shortSummary?: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  details?: unknown;
}

/** `agentInvoked: false` means the prompt completed locally and no `prompt_result` follows. */
export interface PromptAck { agentInvoked?: boolean }

export interface LoginProvider { id: string; name: string; available: boolean; authenticated: boolean }
export interface LogoutAccount {
  credentialId: number;
  provider: string;
  label: string;
  detail: string;
  type: 'api_key' | 'oauth';
  active: boolean;
}

/** Command params and results for the commands the adapter maps today. */
export interface RpcCommandMap {
  negotiate_protocol: { params: { protocolVersion: number }; result: { protocolVersion: number } };
  prompt: { params: { message: string; images?: ImageContent[]; streamingBehavior?: StreamingBehavior }; result: PromptAck };
  steer: { params: { message: string; images?: ImageContent[] }; result: undefined };
  follow_up: { params: { message: string; images?: ImageContent[] }; result: undefined };
  abort: { params: undefined; result: undefined };
  abort_and_prompt: { params: { message: string; images?: ImageContent[] }; result: PromptAck };
  new_session: { params: { parentSession?: string }; result: CancellationResult };
  open_session: { params: { sessionDir: string; provider?: string; modelId?: string }; result: OpenSessionResult };
  switch_session: { params: { sessionPath: string; provider?: string; modelId?: string }; result: CancellationResult };
  get_state: { params: undefined; result: SessionState };
  get_available_commands: { params: undefined; result: AvailableSlashCommand[] };
  get_entries: { params: { since?: string }; result: SessionEntries };
  get_tree: { params: undefined; result: SessionTree };
  get_messages: { params: undefined; result: AgentMessage[] };
  get_messages_page: { params: { cursor?: string; limit?: number }; result: MessagesPage };
  get_last_assistant_text: { params: undefined; result: string | null };
  get_available_models: { params: undefined; result: ModelInfo[] };
  set_model: { params: { provider: string; modelId: string }; result: ModelInfo };
  set_thinking_level: { params: { level: ThinkingLevel }; result: undefined };
  get_available_thinking_levels: { params: undefined; result: ThinkingLevel[] };
  get_session_stats: { params: undefined; result: SessionStats };
  get_session_lease: { params: { sessionIds: string[] }; result: { held: string[]; unknown: string[] } };
  set_session_name: { params: { name: string }; result: undefined };
  set_event_filter: { params: { events: string[] | null; messageUpdates?: 'full' | 'delta' }; result: string[] | null };
  set_host_tools: { params: { tools: HostToolDefinition[] }; result: string[] };
  set_host_uri_schemes: { params: { schemes: HostUriSchemeDefinition[] }; result: string[] };
  set_ask_dialog: { params: { enabled: boolean }; result: boolean };
  set_subagent_subscription: { params: { level: SubagentSubscriptionLevel }; result: SubagentSubscriptionLevel };
  get_subagents: { params: undefined; result: SubagentSnapshot[] };
  set_todos: { params: { phases: TodoPhase[] }; result: TodoPhase[] };
  bash: { params: { command: string }; result: BashResult };
  abort_bash: { params: undefined; result: undefined };
  compact: { params: { customInstructions?: string }; result: CompactionResult };
  fork: { params: { entryId?: string }; result: CancellationResult };
  branch: { params: { entryId: string }; result: BranchResult };
  navigate_tree: { params: { entryId: string; summarize?: boolean; customInstructions?: string }; result: NavigateTreeResult };
  set_label: { params: { entryId: string; label?: string }; result: undefined };
  get_branch_messages: { params: undefined; result: BranchMessage[] };
  export_html: { params: { outputPath?: string }; result: string };
  handoff: { params: { customInstructions?: string }; result: HandoffResult | null };
  get_login_providers: { params: undefined; result: LoginProvider[] };
  login: { params: { providerId: string }; result: string };
  get_logout_accounts: { params: { providerId: string }; result: LogoutAccount[] };
  logout: { params: { providerId: string; credentialId: number }; result: { remainingSource?: string } };
}

export type RpcCommandName = keyof RpcCommandMap;
export type RpcCommandParams<K extends RpcCommandName> = RpcCommandMap[K]['params'];
export type RpcCommandResult<K extends RpcCommandName> = RpcCommandMap[K]['result'];

/** Commands that end with a `prompt_result` frame instead of resolving on `response`. */
export const RPC_PROMPT_COMMANDS: readonly string[] = ['prompt', 'abort_and_prompt'];

/** Response deadlines omp documents for slow commands, in milliseconds. */
export const RPC_COMMAND_TIMEOUTS: Record<string, number> = {
  prompt: 30_000,
  abort_and_prompt: 30_000,
  bash: 600_000,
  compact: 600_000,
  navigate_tree: 600_000,
  login: 600_000,
  dictation_start: 600_000,
  dictation_stop: 600_000,
  predict_word: 155_000,
};

/**
 * Commands whose `response.data` is a single-field envelope, from the protocol table's
 * `unwrap` column. omp's own RPC client returns `data[field]` to its callers, so we do
 * the same and every command result matches the type its name promises.
 */
export const RPC_COMMAND_UNWRAP: Record<string, string> = {
  set_slow_mode: 'enabled',
  set_ask_dialog: 'enabled',
  get_available_commands: 'commands',
  set_todos: 'todoPhases',
  set_host_tools: 'toolNames',
  set_host_uri_schemes: 'schemes',
  set_subagent_subscription: 'level',
  set_event_filter: 'events',
  get_subagents: 'subagents',
  cancel_subagent: 'cancelled',
  live_start: 'voice',
  live_mute: 'muted',
  dictation_stop: 'text',
  get_available_models: 'models',
  get_available_thinking_levels: 'levels',
  set_cache_warming: 'mode',
  export_html: 'path',
  get_branch_messages: 'messages',
  get_last_assistant_text: 'text',
  get_messages: 'messages',
  get_login_providers: 'providers',
  login: 'providerId',
  get_logout_accounts: 'accounts',
  predict_word: 'suffix',
  btw: 'record',
  btw_cancel: 'cancelled',
  get_btw_history: 'records',
};

/** Commands that may answer with `data: null`; callers must tolerate a null result. */
export const RPC_NULLABLE_COMMANDS: ReadonlySet<string> = new Set([
  'cycle_model',
  'cycle_thinking_level',
  'handoff',
]);

/**
 * Apply omp's unwrap rule to a raw `response.data` payload. A payload that is not an
 * object, or an envelope without the expected field, is returned unchanged.
 */
export function unwrapCommandResult<T = unknown>(command: string, data: unknown): T {
  if (data === null || data === undefined) return data as T;
  const field = RPC_COMMAND_UNWRAP[command];
  if (!field || typeof data !== 'object' || Array.isArray(data)) return data as T;
  const envelope = data as Record<string, unknown>;
  return (field in envelope ? envelope[field] : data) as T;
}
