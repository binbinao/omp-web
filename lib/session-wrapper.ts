/**
 * The session interface two runtimes share (docs/adr/0010-omp-rpc-runtime.md).
 *
 * `SessionWrapper` is what the server's session registry holds: one live session, whether the
 * pi SDK session runs in this process (`lib/agent-session-wrapper.ts`) or an `omp --mode rpc`
 * child owns it (`lib/omp-rpc/omp-wrapper.ts`). The members every caller may use are here.
 *
 * pi-only behavior (the in-memory SDK session, extension binding, the idle timer, tool
 * selection, the MCP host and MCP debug state) lives on `PiSessionWrapper`, which only
 * `AgentSessionWrapper` implements. Callers reach it through `piSession(wrapper)`, never by
 * reading a wrapper's private fields.
 */
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ServerAgentEvent } from "./agent-events";
import type { DebugMcpHost, DebugWrapperSnapshot } from "./debug-types";
import type { ExtensionUiHost } from "./extension-ui-host";
import type { AgentSessionLike } from "./pi-types";
import type { StartupIssue } from "./startup-issues";

export type SessionRuntimeKind = "pi" | "omp";

/** What model and level a pi session runs on, or will once its deferred switch is made. */
export type StartupModelTarget = { provider: string; id: string; thinkingLevel?: string };

/** One live session, as both runtimes answer it. */
export interface SessionWrapper {
  /** Which runtime owns the session behind this wrapper. */
  readonly runtime: SessionRuntimeKind;
  readonly sessionId: string;
  readonly sessionFile: string;
  readonly cwd: string;
  readonly streamingMessage: AgentMessage | undefined;
  readonly isStreaming: boolean;

  start(): void;
  waitUntilReady(): Promise<void>;
  isAlive(): boolean;
  isRunning(): boolean;
  isAwaitingInput(): boolean;
  waitUntilDisposed(timeoutMs: number): Promise<boolean>;
  onEvent(listener: (event: ServerAgentEvent) => void): () => void;
  onDestroy(callback: () => void): void;
  addStartupIssue(issue: StartupIssue): void;
  getDebugSnapshot(): DebugWrapperSnapshot;
  send(command: Record<string, unknown>): Promise<unknown>;
  destroy(): void;
  shutdown(): Promise<void>;

  /**
   * The live in-memory pi SessionManager, when this runtime has one. The omp child owns the
   * transcript, so its wrapper answers `undefined` and readers fall back to the session file.
   */
  liveSessionManager(): SessionManager | undefined;
  /** The pi model runtime for transcript notices; `undefined` on the omp runtime. */
  modelRuntime(): AgentSessionLike["modelRuntime"] | undefined;
}

/** The pi wrapper's own surface: the SDK session and the lifecycle pi's runtime adds. */
export interface PiSessionWrapper extends SessionWrapper {
  readonly runtime: "pi";
  /** The pi SDK session this wrapper owns; the old public `inner` field is gone. */
  readonly agentSession: AgentSessionLike;
  /** pi's extension UI host (web cards, frames, dialogs); the omp runtime has none here. */
  readonly ui: ExtensionUiHost;
  liveSessionManager(): SessionManager;
  modelRuntime(): AgentSessionLike["modelRuntime"];

  waitForCompactionContinuation(): Promise<void> | undefined;
  isChatOnly(): boolean;
  hasSuppressedCompletionNotifications(): boolean;
  beginExtensionBinding(): void;
  renewIdleTimer(): void;
  evictIfDiskAhead(): boolean;
  waitForStateRead(): Promise<void>;
  setActiveToolSelection(toolNames: string[], carry?: readonly string[]): void;
  pendingStartupModel(): StartupModelTarget | null;
  startupModel(): { model?: { provider: string; id: string }; thinkingLevel?: string };
  prepareMcpForRun(signal: AbortSignal): Promise<boolean>;
  isExtensionShutdownRequested(): boolean;
  extensionFrameEvents(): ServerAgentEvent[];
  getMcpDebugSnapshot(): DebugMcpHost | null;
}

/** A wrapper or a stale one read off the hot-reload registry; only `runtime`/`inner` are probed. */
export type SessionLike = Omit<Partial<SessionWrapper>, "runtime" | "sessionFile"> & {
  runtime?: unknown;
  inner?: unknown;
  sessionFile?: unknown;
};

const legacyPiAdapters = new WeakMap<object, PiSessionWrapper>();

/** The pi SDK session a pre-hot-reload wrapper kept in `inner`, when it holds one. */
function legacyInner(wrapper: SessionLike): AgentSessionLike | undefined {
  const inner = wrapper.inner;
  return inner !== null && typeof inner === "object" ? inner as AgentSessionLike : undefined;
}

/**
 * The pi wrapper behind a legacy (pre-hot-reload) shape: it has `inner` and no `runtime` field.
 * Delegates every other member to the original object through a Proxy, filling the capability
 * methods added with `SessionWrapper` from `inner`, so a dev server that hot-reloaded keeps
 * its live pi sessions working until they close.
 */
function legacyPiAdapter(wrapper: SessionLike, inner: AgentSessionLike): PiSessionWrapper {
  const cached = legacyPiAdapters.get(wrapper as object);
  if (cached) return cached;
  const adapter = new Proxy(wrapper as object, {
    get(object, property) {
      if (property === "runtime") return "pi";
      if (property === "agentSession") return inner;
      if (property === "liveSessionManager") return () => inner.sessionManager;
      if (property === "modelRuntime") return () => inner.modelRuntime;
      const value = Reflect.get(object, property, object);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(object) : value;
    },
  }) as unknown as PiSessionWrapper;
  legacyPiAdapters.set(wrapper as object, adapter);
  return adapter;
}

/**
 * The pi wrapper when this session runs on pi, else `undefined`.
 *
 * A new wrapper answers with its `runtime` discriminant (safe across route bundles and hot
 * reloads). A wrapper built before the discriminant existed has none; it is recognized as the
 * pi shape only when it still exposes `inner`.
 */
export function piSession(wrapper: SessionLike | undefined | null): PiSessionWrapper | undefined {
  if (!wrapper) return undefined;
  const runtime = wrapper.runtime;
  if (runtime === "pi") return wrapper as unknown as PiSessionWrapper;
  if (runtime !== undefined) return undefined;
  const inner = legacyInner(wrapper);
  return inner ? legacyPiAdapter(wrapper, inner) : undefined;
}

