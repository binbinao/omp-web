/**
 * pi-web's session wrapper over one omp RPC session (docs/adr/0010-omp-rpc-runtime.md).
 *
 * The server reads a session through `AgentSessionWrapper` (lib/agent-session-wrapper.ts): the
 * routes under app/api/agent/, the stream in lib/agent-event-stream.ts and the registry in
 * lib/rpc-manager.ts each call a small, fixed set of members. This class answers those reads
 * from an `OmpSession`, so nothing downstream of `startRpcSession()` changes.
 *
 * The two runtimes are not the same shape, and every difference is an answer, not a guess:
 *
 *  - a run ends when omp's `prompt_result` arrives (projected as `prompt_done`), not when the
 *    turn's `agent_end` does, so `isRunning()` counts runs in flight as well as streaming;
 *  - waiting for a person is an unanswered extension UI request, which is why the pending ones
 *    are replayed to a stream that opens late;
 *  - the idle timer, the MCP host, extension binding and the tool-selection API belong to pi's
 *    own runtime. They are no-ops here, each with a note, and `getDebugSnapshot()` reports the
 *    shapes rather than pretending the features exist.
 *
 * `toPiWebWrapper()` is the only cast in the repository, and `OmpRuntimeSurface` keeps it honest:
 * every member the server reads is named there and checked by tsc, so the build fails when a
 * route starts reading a member this class does not have.
 */
import { randomUUID } from "crypto";
import { errorMessage } from "../errors";
// Type-only: the transcript's message shape is pi-ai's, which omp's frames also carry.
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ServerAgentEvent } from "../agent-events";
import type { DebugMcpHost, DebugWrapperRun, DebugWrapperSnapshot } from "../debug-types";
import type { StartupIssue } from "../startup-issues";
import type { AgentSessionWrapper } from "../agent-session-wrapper";
import type { BrowserCommand } from "./command-map";
import { OmpSession, type OmpSessionOptions } from "./omp-session";
import { ompStartupHint, type OmpSpawn, type OmpTransport } from "./transport";

type EventListener = (event: ServerAgentEvent) => void;

/** Startup notices a page is given; a failing runtime can report several at once. */
const STARTUP_NOTICE_LIMIT = 8;

export interface OmpAgentSessionWrapperOptions {
  /** pi-web's key for this session; omp's own id replaces it once the child reports one. */
  sessionId: string;
  /** An omp session file to continue; a fresh omp session starts when it is absent. */
  sessionFile?: string;
  cwd: string;
  binary?: string;
  agentDir?: string;
  args?: string[];
  env?: Record<string, string | undefined>;
  /** Applied after the handshake; omp's own defaults stand when absent. */
  model?: OmpSessionOptions["model"];
  thinkingLevel?: OmpSessionOptions["thinkingLevel"];
  messageUpdates?: OmpSessionOptions["messageUpdates"];
  readyTimeoutMs?: number;
  spawnImpl?: OmpSpawn;
  /** A ready transport, for tests. */
  transport?: OmpTransport;
  /** Told omp's session file as soon as there is one, so the server can cache the path. */
  onSessionFile?: (sessionFile: string) => void;
}

export class OmpAgentSessionWrapper {
  readonly #options: OmpAgentSessionWrapperOptions;
  readonly #omp: OmpSession;
  readonly #listeners = new Set<EventListener>();
  /** Extension UI requests the page has not answered, replayed to a stream that opens later. */
  readonly #pendingUiEvents = new Map<string, ServerAgentEvent>();
  readonly #startupNotices: ServerAgentEvent[] = [];
  readonly #unsubscribe: () => void;
  readonly #disposed: Promise<void>;
  #resolveDisposed: () => void = () => {};
  #sessionId: string;
  /** Empty until omp reports a file: the same shape the SDK wrapper answers with. */
  #sessionFile: string;
  readonly cwd: string;
  #started: Promise<void> | null = null;
  #destroyCallback: (() => void) | null = null;
  #destroyed = false;
  /** Prompts accepted but not yet settled: a run outlives the ack that answers it. */
  #pendingRuns = 0;
  #bashRunning = false;
  #compacting = false;
  #activeToolNames: readonly string[] = [];
  #createdAt: number | null = null;
  #startedAt: number | null = null;
  #closingAt: number | null = null;
  #lastEvent: { type: string; at: number } | null = null;
  #lastCommand: { type: string; at: number } | null = null;

  constructor(options: OmpAgentSessionWrapperOptions) {
    this.#options = options;
    this.#sessionId = options.sessionId;
    this.#sessionFile = options.sessionFile ? options.sessionFile : "";
    this.cwd = options.cwd;
    this.#disposed = new Promise<void>((resolve) => { this.#resolveDisposed = resolve; });
    const ompOptions: OmpSessionOptions = {
      cwd: options.cwd,
      clientSessionId: options.sessionId,
      ...(this.#sessionFile ? { sessionFile: this.#sessionFile } : {}),
      ...(options.binary ? { binary: options.binary } : {}),
      ...(options.agentDir ? { agentDir: options.agentDir } : {}),
      ...(options.args ? { args: options.args } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
      ...(options.messageUpdates ? { messageUpdates: options.messageUpdates } : {}),
      ...(options.readyTimeoutMs ? { readyTimeoutMs: options.readyTimeoutMs } : {}),
      ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
      ...(options.transport ? { transport: options.transport } : {}),
    };
    this.#omp = new OmpSession(ompOptions);
    this.#unsubscribe = this.#omp.onEvent((event) => this.#handleEvent(event));
  }

  // -- identity ----------------------------------------------------------------

  get sessionId(): string {
    return this.#sessionId;
  }

  get sessionFile(): string {
    return this.#sessionFile;
  }

  /** omp's process id, or undefined before the child is up. */
  get pid(): number | undefined {
    return this.#omp.pid;
  }

  // -- lifecycle ---------------------------------------------------------------

  /** The registry calls this; the start runs once and `waitUntilReady()` awaits it. */
  start(): void {
    void this.ensureStarted().catch(() => undefined);
  }

  waitUntilReady(): Promise<void> {
    return this.ensureStarted();
  }

  /** A start that failed stays failed: every later read gets the same error. */
  ensureStarted(): Promise<void> {
    this.#started ??= this.#start();
    return this.#started;
  }

  async #start(): Promise<void> {
    this.#startedAt = Date.now();
    try {
      await this.#omp.start();
    } catch (error) {
      // omp says why on its stderr ('No default model selected', a missing key). The route shows
      // the message, so the hint belongs in it instead of on a console line nobody reads.
      const hint = ompStartupHint(this.#omp.stderrText());
      const message = errorMessage(error);
      throw new Error(hint ? message + " (" + hint + ")" : message);
    }
    this.#sessionId = this.#omp.sessionId || this.#sessionId;
    const file = this.#omp.sessionFile;
    if (file) {
      this.#sessionFile = file;
      try {
        this.#options.onSessionFile?.(file);
      } catch {
        // The caller's path cache is best effort; a failed cache write is not a failed session.
      }
    }
    this.#createdAt = Date.now();
  }

  isAlive(): boolean {
    return !this.#destroyed && this.#omp.isAlive();
  }

  /** A run in flight: omp's own streaming flag plus prompts whose `prompt_result` is still out. */
  isRunning(): boolean {
    return this.#pendingRuns > 0 || this.#omp.isStreaming();
  }

  get isStreaming(): boolean {
    return this.isRunning();
  }

  get streamingMessage(): AgentMessage | undefined {
    return this.#omp.streamingMessage() ?? undefined;
  }

  isAwaitingInput(): boolean {
    return this.#omp.pendingExtensionUiIds().length > 0;
  }

  isChatOnly(): boolean {
    // Chat only is pi-web's preset (no tools, no extensions, no context files). omp is given its
    // own runtime, so this session is never one.
    return false;
  }

  hasSuppressedCompletionNotifications(): boolean {
    return false;
  }

  /** pi-web binds pi's extensions to the SDK session; omp binds its own in its own process. */
  beginExtensionBinding(): void {}

  /** pi-web's idle timer closes SDK sessions it owns; omp's child is closed by the registry. */
  renewIdleTimer(): void {}

  /** Nothing to evict: the child keeps the transcript, and the page reads it from omp's file. */
  evictIfDiskAhead(): boolean {
    return false;
  }

  /** This start never waits on a session_start dialog: omp answers get_state directly. */
  waitForStateRead(): Promise<void> {
    return Promise.resolve();
  }

  /** pi-web's tool selection is its runtime's; omp's own tool set stands (see the ADR). */
  setActiveToolSelection(toolNames: string[], _carry?: readonly string[]): void {
    this.#activeToolNames = toolNames;
  }

  /** What a page opened later still needs: the notice, as an extension UI notify request. */
  addStartupIssue(issue: StartupIssue): void {
    const notice: ServerAgentEvent = {
      type: "extension_ui_request",
      id: randomUUID(),
      method: "notify",
      notifyType: issue.type,
      message: issue.message,
    };
    if (this.#startupNotices.length < STARTUP_NOTICE_LIMIT) this.#startupNotices.push(notice);
    for (const listener of this.#listeners) this.#deliver(listener, notice);
  }

  /** pi-web's extension status bar and widgets are its runtime's; omp has none here. */
  extensionFrameEvents(): ServerAgentEvent[] {
    return [];
  }

  isExtensionShutdownRequested(): boolean {
    return false;
  }

  onDestroy(callback: () => void): void {
    this.#destroyCallback = callback;
  }

  /** Synchronous, as the registry's process-exit handler needs; the child sees its stdin close. */
  destroy(): void {
    if (this.#destroyed) return;
    this.#closingAt = Date.now();
    this.#unsubscribe();
    void this.#omp.destroy().catch(() => undefined);
    this.#finishDestroy();
  }

  async shutdown(): Promise<void> {
    if (this.#destroyed) return;
    this.#closingAt = Date.now();
    this.#unsubscribe();
    try {
      await this.#omp.destroy();
    } catch {
      // The child is going away either way; the registry does not need the reason.
    }
    this.#finishDestroy();
  }

  #finishDestroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#resolveDisposed();
    const callback = this.#destroyCallback;
    this.#destroyCallback = null;
    callback?.();
  }

  async waitUntilDisposed(timeoutMs: number): Promise<boolean> {
    if (this.#destroyed) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    });
    return Promise.race([this.#disposed.then(() => true), timedOut]).finally(() => clearTimeout(timer));
  }

  // -- events ------------------------------------------------------------------

  onEvent(listener: EventListener): () => void {
    this.#listeners.add(listener);
    // Replay before returning: the stream reads the pending extension UI ids from the events it
    // sees synchronously here (lib/agent-event-stream.ts), and a page that opens its stream after
    // a prompt was accepted would otherwise never see the card that prompt opened.
    this.#syncPendingUi();
    for (const event of this.#pendingUiEvents.values()) this.#deliver(listener, event);
    for (const event of this.#startupNotices) this.#deliver(listener, event);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #deliver(listener: EventListener, event: ServerAgentEvent): void {
    try {
      listener(event);
    } catch {
      // One stream's failure must not stop the transcript for the others.
    }
  }

  #handleEvent(event: ServerAgentEvent): void {
    this.#lastEvent = { type: event.type, at: Date.now() };
    if (event.type === "prompt_done" || event.type === "prompt_error") {
      this.#pendingRuns = Math.max(0, this.#pendingRuns - 1);
    }
    if (event.type === "extension_ui_request" && typeof event.id === "string") {
      this.#pendingUiEvents.set(event.id, event);
      this.#syncPendingUi();
    } else if (event.type === "extension_ui_closed") {
      this.#pendingUiEvents.delete(event.id);
    }
    for (const listener of this.#listeners) this.#deliver(listener, event);
  }

  /** Keeps the replayable cards to the ones omp still waits on (the page answers through `send`). */
  #syncPendingUi(): void {
    if (this.#pendingUiEvents.size === 0) return;
    const pending = new Set(this.#omp.pendingExtensionUiIds());
    for (const id of this.#pendingUiEvents.keys()) {
      if (!pending.has(id)) this.#pendingUiEvents.delete(id);
    }
  }

  // -- the browser command boundary --------------------------------------------

  /** One `POST /api/agent/{id}` command. omp's own refusal and error shapes are pi-web's too. */
  async send(command: Record<string, unknown>): Promise<unknown> {
    const type = typeof command.type === "string" ? command.type : "";
    this.#lastCommand = { type, at: Date.now() };
    const startsRun = type === "prompt" || type === "abort_and_prompt";
    if (startsRun) this.#pendingRuns += 1;
    this.#bashRunning = type === "bash";
    this.#compacting = type === "compact";
    try {
      return await this.#omp.send(command as BrowserCommand);
    } catch (error) {
      // A refused prompt never started a run: the count must not wait for a prompt_result that
      // belongs to nothing.
      if (startsRun) this.#pendingRuns = Math.max(0, this.#pendingRuns - 1);
      throw error;
    } finally {
      if (type === "bash") this.#bashRunning = false;
      if (type === "compact") this.#compacting = false;
    }
  }

  // -- the debug panel ---------------------------------------------------------

  getDebugSnapshot(): DebugWrapperSnapshot {
    return {
      sessionId: this.#sessionId,
      state: this.#destroyed ? "closing" : "alive",
      stale: false,
      subagent: false,
      chatOnly: false,
      createdAt: this.#createdAt,
      startedAt: this.#startedAt,
      closingAt: this.#closingAt,
      extensions: "none",
      run: {
        running: this.isRunning(),
        streaming: this.#omp.isStreaming(),
        promptRunning: this.#pendingRuns > 0,
        pendingPrompts: this.#pendingRuns,
        bashRunning: this.#bashRunning,
        compacting: this.#compacting,
        retrying: false,
        queuedMessages: 0,
        waitingForMcp: false,
        runningTools: 0,
        mutatingCommands: 0,
        replacement: null,
      },
      idle: {
        // pi-web's own idle timer does not exist here: 0 means this session is never closed for
        // idling. omp's child ends with the registry entry that owns it.
        timeoutMs: 0,
        nextCheckAt: null,
        lastResetAt: null,
        forcedByStop: false,
      },
      awaitingInput: this.isAwaitingInput(),
      pendingUiRequests: this.#pendingUiEvents.size,
      customUis: 0,
      eventListeners: this.#listeners.size,
      lastEvent: this.#lastEvent,
      lastCommand: this.#lastCommand,
    };
  }

  getMcpDebugSnapshot(): DebugMcpHost | null {
    // The MCP host is pi-web's, over pi's SDK sessions; omp runs its own servers (see the ADR).
    return null;
  }

  /** Whatever the session layer could not turn into an event, for the debug panel. */
  diagnostics(): string[] {
    return this.#omp.diagnostics();
  }

  stderrText(): string {
    return this.#omp.stderrText();
  }
}

/** Every wrapper member the server reads; a missing one fails the build at `checkSurface`. */
type OmpRuntimeSurface = Pick<
  AgentSessionWrapper,
  | "cwd"
  | "sessionFile"
  | "sessionId"
  | "start"
  | "waitUntilReady"
  | "send"
  | "onEvent"
  | "onDestroy"
  | "destroy"
  | "shutdown"
  | "isAlive"
  | "isRunning"
  | "isAwaitingInput"
  | "isStreaming"
  | "streamingMessage"
  | "isChatOnly"
  | "hasSuppressedCompletionNotifications"
  | "beginExtensionBinding"
  | "waitUntilDisposed"
  | "waitForStateRead"
  | "renewIdleTimer"
  | "evictIfDiskAhead"
  | "setActiveToolSelection"
  | "addStartupIssue"
  | "extensionFrameEvents"
  | "isExtensionShutdownRequested"
  | "getDebugSnapshot"
  | "getMcpDebugSnapshot"
>;

function checkSurface(wrapper: OmpAgentSessionWrapper): OmpRuntimeSurface {
  return wrapper;
}

/**
 * Hand the wrapper to code written for `AgentSessionWrapper`. The cast is the repository's only
 * one, for the SDK-only members no omp path reaches (`inner`, the MCP host, extension APIs);
 * `checkSurface` type-checks every member that is reached.
 */
export function toPiWebWrapper(wrapper: OmpAgentSessionWrapper): AgentSessionWrapper {
  return checkSurface(wrapper) as unknown as AgentSessionWrapper;
}
