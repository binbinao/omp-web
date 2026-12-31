import { cacheSessionPath, invalidateSessionListCache, invalidateSessionManagerCache, readSessionHead } from "./session-reader";
import { realPathOrResolved } from "./paths";
import type { SessionInfo, SubagentSessionStatus } from "./types";
import { settleOrphanedSubagentStatus } from "./subagents";
import type { DebugMcpHost, DebugSessionLifecycle, DebugWrapperSnapshot } from "./debug-types";
import { readSessionLifecycles, recordSessionStart } from "./rpc-session-lifecycle";
import { ompRuntimeSettings } from "./omp-rpc/omp-runtime";
import { ompThinkingLevel, unsupportedCommandError } from "./omp-rpc/command-map";
import { OmpAgentSessionWrapper } from "./omp-rpc/omp-wrapper";
import { refusal } from "./errors";
import type { SessionWrapper } from "./session-wrapper";
import {
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_SHUTDOWN_DEADLINE_MS,
  isReadOnlyCommand,
  resolveSessionIdleTimeoutMs,
  resolveSessionShutdownDeadlineMs,
  type RpcSessionStartOptions,
} from "./session-runtime-constants";

export {
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_SHUTDOWN_DEADLINE_MS,
  isReadOnlyCommand,
  resolveSessionIdleTimeoutMs,
  resolveSessionShutdownDeadlineMs,
};
export type { RpcSessionStartOptions };

// ============================================================================
// Session registry
// ============================================================================

declare global {
  var __piSessions: Map<string, SessionWrapper> | undefined;
  var __piStartLocks: Map<string, Promise<{ session: SessionWrapper; realSessionId: string }>> | undefined;
  /** Debug panel: the id a `__new__…`/`__recreate__…` start registered its wrapper under, while its lock is held. */
  var __piStartRegisteredIds: Map<string, string> | undefined;
  var __piStartingSessionCwds: Map<string, number> | undefined;
}

function getRegistry(): Map<string, SessionWrapper> {
  if (!globalThis.__piSessions) {
    globalThis.__piSessions = new Map();
    const destroy = () => globalThis.__piSessions?.forEach((session) => session.destroy());
    const shutdown = () => {
      const sessions = Array.from(globalThis.__piSessions?.values() ?? []);
      void Promise.allSettled(sessions.map((session) => session.shutdown()));
    };
    // Node cannot await work from an exit handler; direct destruction starts
    // child cleanup synchronously as a final best effort.
    process.once("exit", destroy);
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }
  return globalThis.__piSessions;
}

function registerRpcWrapper(wrapper: SessionWrapper): void {
  const registry = getRegistry();
  const sessionId = wrapper.sessionId;
  if (wrapper.sessionFile) {
    cacheSessionPath(sessionId, wrapper.sessionFile);
    invalidateSessionManagerCache(wrapper.sessionFile);
  }
  // A closing wrapper reports itself dead while shutting down, so the next
  // request registers a replacement under the same id. Finishing later, the
  // closing wrapper must not unregister that replacement.
  wrapper.onDestroy(() => {
    const currentId = wrapper.sessionId;
    if (registry.get(sessionId) === wrapper) registry.delete(sessionId);
    if (currentId !== sessionId && registry.get(currentId) === wrapper) registry.delete(currentId);
  });
  const previous = registry.get(sessionId);
  if (previous && previous !== wrapper && typeof previous.onDestroy === "function") {
    previous.onDestroy(() => {});
  }
  recordSessionStart(sessionId);
  registry.set(sessionId, wrapper);
  wrapper.start();
}

export function getSubagentRun(_sessionId: string): Promise<null> {
  return Promise.resolve(null);
}

export function steerSubagent(_sessionId: string, _message: string): Promise<never> {
  return Promise.reject(refusal("Subagent is not running", 409));
}

export function abortSubagent(_sessionId: string): Promise<boolean> {
  return Promise.resolve(false);
}

function getLocks(): Map<string, Promise<{ session: SessionWrapper; realSessionId: string }>> {
  if (!globalThis.__piStartLocks) globalThis.__piStartLocks = new Map();
  return globalThis.__piStartLocks;
}

// Bookkeeping for getRpcStartingSessionIds() only: a failure here must never fail a start.
function recordStartRegisteredId(startKey: string, realSessionId: string): void {
  try {
    if (startKey === realSessionId) return;
    if (!(globalThis.__piStartRegisteredIds instanceof Map)) globalThis.__piStartRegisteredIds = new Map();
    globalThis.__piStartRegisteredIds.set(startKey, realSessionId);
  } catch {
    // The panel counts this start as starting until its lock goes.
  }
}

function forgetStartRegisteredId(startKey: string): void {
  try {
    const registered = globalThis.__piStartRegisteredIds;
    if (registered instanceof Map) registered.delete(startKey);
  } catch {
    // Nothing reads a key whose lock is gone.
  }
}

const CLOSING_SESSION_WAIT_MARGIN_MS = 1_000;
const closingSessionWaits = new WeakMap<SessionWrapper, { done: boolean; promise: Promise<void> }>();

/**
 * The wait for a wrapper of `sessionId` that is shutting down, or null when there is none
 * left to wait for. Bounded so a dispose that never returns cannot keep the session from
 * starting again.
 */
function closingRpcSessionWait(sessionId: string): Promise<void> | null {
  const closing = getRegistry().get(sessionId);
  if (!closing || closing.isAlive() || typeof closing.waitUntilDisposed !== "function") return null;
  let wait = closingSessionWaits.get(closing);
  if (!wait) {
    const entry = { done: false, promise: Promise.resolve() };
    entry.promise = closing.waitUntilDisposed(2 * SESSION_SHUTDOWN_DEADLINE_MS + CLOSING_SESSION_WAIT_MARGIN_MS)
      .then((disposed) => {
        if (!disposed) console.warn(`[pi-web] session ${sessionId} is still shutting down; starting it again anyway`);
      })
      .finally(() => { entry.done = true; });
    closingSessionWaits.set(closing, entry);
    wait = entry;
  }
  return wait.done ? null : wait.promise;
}

function getStartingSessionCwds(): Map<string, number> {
  if (!globalThis.__piStartingSessionCwds) globalThis.__piStartingSessionCwds = new Map();
  return globalThis.__piStartingSessionCwds;
}

function trackStartingSession(cwd: string): () => void {
  const startingCwds = getStartingSessionCwds();
  const key = realPathOrResolved(cwd);
  startingCwds.set(key, (startingCwds.get(key) ?? 0) + 1);
  return () => {
    const remaining = (startingCwds.get(key) ?? 1) - 1;
    if (remaining > 0) startingCwds.set(key, remaining);
    else startingCwds.delete(key);
  };
}

export function getRpcSession(sessionId: string): SessionWrapper | undefined {
  return getRegistry().get(sessionId);
}

/**
 * The session's wrapper while it is alive. A closing wrapper is left out.
 */
export function getLiveRpcSession(sessionId: string): SessionWrapper | undefined {
  const rpc = getRpcSession(sessionId);
  return rpc?.isAlive() ? rpc : undefined;
}

/**
 * The omp child owns and writes the session file directly, so there is no stale
 * in-memory pi SessionManager to evict.
 */
export function evictStaleRpcSession(_sessionId: string, _commandType: string): boolean {
  return false;
}

/** No-op under the omp runtime: omp manages its own queue modes. */
export async function applyQueueModesToLiveSessions(): Promise<void> {}

export async function renameRpcSession(sessionId: string, _name: string, writeToDisk: () => boolean): Promise<boolean> {
  for (;;) {
    const wrapper = getRegistry().get(sessionId);
    if (wrapper?.isAlive()) {
      throw refusal("Session renaming is not available with the omp runtime", 400);
    }
    const pending = getLocks().get(sessionId) ?? closingRpcSessionWait(sessionId);
    if (!pending) return writeToDisk();
    await pending.catch(() => undefined);
  }
}

export interface SetRpcSessionToolsResult {
  session: SessionWrapper;
  sessionId: string;
  recreated: boolean;
}

export async function setRpcSessionTools(
  _sessionId: string,
  _sessionFile: string | undefined,
  _requestedToolNames: unknown,
): Promise<SetRpcSessionToolsResult> {
  throw unsupportedCommandError("set_tools");
}

export function subagentDisplayStatus(sessionId: string, persisted: SubagentSessionStatus): SubagentSessionStatus {
  if (getRegistry().get(sessionId)?.isRunning()) return "running";
  return settleOrphanedSubagentStatus(persisted);
}

export function withSubagentDisplayStatus(sessions: SessionInfo[]): SessionInfo[] {
  return sessions.map((session) => {
    const relation = session.relation;
    if (relation?.kind !== "subagent") return session;
    const status = subagentDisplayStatus(session.id, relation.status);
    return status === relation.status ? session : { ...session, relation: { ...relation, status } };
  });
}

/**
 * Live omp sessions persist directly through the child process and have no
 * in-memory SessionManager to project into the session list.
 */
export function getRpcSessionInfos(_options: { includeTransient?: boolean } = {}): SessionInfo[] {
  return [];
}

export function hasBusyRpcSessionForCwd(cwd: string): boolean {
  const targetCwd = realPathOrResolved(cwd);
  if (getStartingSessionCwds().has(targetCwd)) return true;
  return Array.from(getRegistry().values()).some(
    (session) => realPathOrResolved(session.cwd) === targetCwd && session.isRunning(),
  );
}

export async function destroyRpcSessionsForCwd(cwd: string): Promise<number> {
  const targetCwd = realPathOrResolved(cwd);
  const sessions = Array.from(getRegistry().values()).filter(
    (session) => realPathOrResolved(session.cwd) === targetCwd,
  );
  await Promise.all(sessions.map((session) => session.shutdown()));
  return sessions.length;
}

export function getRunningRpcSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getRegistry()) {
    if (session.isRunning()) ids.add(session.sessionId || sessionId);
  }
  return [...ids];
}

export function getAwaitingInputRpcSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getRegistry()) {
    if (session.isAwaitingInput()) ids.add(session.sessionId || sessionId);
  }
  return [...ids];
}

/** One registered wrapper as the debug panel reads it (lib/debug-snapshot.ts). */
export interface RpcSessionDebugEntry {
  snapshot: DebugWrapperSnapshot;
  /** Matches liveness providers registered by file; never sent to the browser. */
  sessionFile: string | null;
  readMcp(): DebugMcpHost | null;
}

type MaybeStaleWrapper = Partial<Pick<SessionWrapper, "isAlive" | "isRunning" | "getDebugSnapshot">> & {
  runtime?: unknown;
};

/** A wrapper built before a hot reload has no getDebugSnapshot(): only state and running are known. */
function staleWrapperSnapshot(sessionId: string, wrapper: MaybeStaleWrapper): DebugWrapperSnapshot {
  let alive = false;
  let running = false;
  try { alive = typeof wrapper.isAlive === "function" && wrapper.isAlive() === true; } catch { /* unknown: closing */ }
  try { running = typeof wrapper.isRunning === "function" && wrapper.isRunning() === true; } catch { /* unknown: idle */ }
  return {
    sessionId,
    state: alive ? "alive" : "closing",
    stale: true,
    subagent: false,
    chatOnly: false,
    createdAt: null,
    startedAt: null,
    closingAt: null,
    extensions: "none",
    run: {
      running,
      streaming: false,
      promptRunning: false,
      pendingPrompts: 0,
      bashRunning: false,
      compacting: false,
      retrying: false,
      queuedMessages: 0,
      waitingForMcp: false,
      runningTools: 0,
      mutatingCommands: 0,
      replacement: null,
    },
    idle: { timeoutMs: SESSION_IDLE_TIMEOUT_MS, nextCheckAt: null, lastResetAt: null, forcedByStop: false },
    awaitingInput: false,
    pendingUiRequests: 0,
    customUis: 0,
    eventListeners: 0,
    lastEvent: null,
    lastCommand: null,
  };
}

/**
 * Every registered wrapper, closing ones included, for the debug panel.
 */
export function getRpcSessionDebugSnapshots(): RpcSessionDebugEntry[] {
  const registry = globalThis.__piSessions;
  if (!(registry instanceof Map)) return [];
  const entries: RpcSessionDebugEntry[] = [];
  for (const [key, session] of registry) {
    const wrapper = session as MaybeStaleWrapper & { readonly sessionFile?: unknown };
    let snapshot: DebugWrapperSnapshot;
    try {
      snapshot = typeof wrapper.getDebugSnapshot === "function"
        ? wrapper.getDebugSnapshot()
        : staleWrapperSnapshot(key, wrapper);
    } catch {
      snapshot = staleWrapperSnapshot(key, wrapper);
    }
    if (!snapshot.sessionId) snapshot = { ...snapshot, sessionId: key };
    let sessionFile: string | null = null;
    try {
      sessionFile = typeof wrapper.sessionFile === "string" && wrapper.sessionFile ? wrapper.sessionFile : null;
    } catch { /* matched by id only */ }
    entries.push({
      snapshot,
      sessionFile,
      readMcp: () => null,
    });
  }
  return entries;
}

/** The start and close history of a session id; null when no wrapper was started for it. */
export function getRpcSessionLifecycle(sessionId: string): DebugSessionLifecycle | null {
  const lifecycle = readSessionLifecycles()?.get(sessionId);
  if (!lifecycle || typeof lifecycle.starts !== "number") return null;
  return {
    starts: lifecycle.starts,
    firstStartedAt: lifecycle.firstStartedAt,
    lastStartedAt: lifecycle.lastStartedAt,
    lastClosedAt: lifecycle.lastClosedAt ?? null,
  };
}

/**
 * The startRpcSession() calls under way with no alive wrapper yet.
 */
export function getRpcStartingSessionIds(): string[] {
  const locks = globalThis.__piStartLocks;
  if (!(locks instanceof Map)) return [];
  const sessions = globalThis.__piSessions;
  const registered = globalThis.__piStartRegisteredIds;
  const ids: string[] = [];
  for (const key of locks.keys()) {
    const registeredId = registered instanceof Map ? registered.get(key) : undefined;
    const id = typeof registeredId === "string" && registeredId ? registeredId : key;
    const wrapper = sessions instanceof Map ? sessions.get(id) as MaybeStaleWrapper | undefined : undefined;
    let alive = false;
    try { alive = typeof wrapper?.isAlive === "function" && wrapper.isAlive() === true; } catch { /* starting */ }
    if (!alive) ids.push(key);
  }
  return ids;
}

export function getCompletionNotificationSuppressedRpcSessionIds(): string[] {
  return [];
}

/**
 * Get or create an `omp --mode rpc` session for the given session id.
 */
export async function startRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string | undefined,
  options: RpcSessionStartOptions = {},
): Promise<{ session: SessionWrapper; realSessionId: string }> {
  const registry = getRegistry();
  const locks = getLocks();

  const existing = registry.get(sessionId);
  if (existing?.isAlive()) return { session: existing, realSessionId: sessionId };

  const inflight = locks.get(sessionId);
  if (inflight) return inflight;

  const closingWait = closingRpcSessionWait(sessionId);
  if (closingWait) {
    const waiting: Promise<{ session: SessionWrapper; realSessionId: string }> = closingWait.then(() => {
      if (locks.get(sessionId) === waiting) locks.delete(sessionId);
      return startRpcSession(sessionId, sessionFile, cwd, options);
    });
    locks.set(sessionId, waiting);
    return waiting;
  }

  return startOmpRpcSession(sessionId, sessionFile, cwd, options);
}

/**
 * Start one `omp --mode rpc` child process per session and register it in the
 * shared session registry. Readiness is awaited before registering so startup
 * failures surface with omp's stderr immediately.
 */
async function startOmpRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string | undefined,
  options: RpcSessionStartOptions,
): Promise<{ session: SessionWrapper; realSessionId: string }> {
  const workingDir = cwd ?? (sessionFile ? readSessionHead(sessionFile)?.header.cwd : undefined);
  if (!workingDir) throw new Error("cwd is required for a new session");
  const locks = getLocks();
  const thinkingLevel = ompThinkingLevel(options.thinkingLevel);
  const wrapper = new OmpAgentSessionWrapper({
    sessionId,
    ...(sessionFile ? { sessionFile } : {}),
    cwd: workingDir,
    ...ompRuntimeSettings(),
    ...(options.initialModel ? { model: options.initialModel } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    onSessionFile: (file) => rememberOmpSessionFile(wrapper, file),
    onSessionChanged: (prevId, nextId, file) => rekeyOmpWrapper(wrapper, prevId, nextId, file),
  });
  const finishStartingSession = trackStartingSession(workingDir);
  const starting: Promise<{ session: SessionWrapper; realSessionId: string }> = (async () => {
    try {
      await wrapper.waitUntilReady();
    } catch (error) {
      wrapper.destroy();
      throw error;
    }
    registerRpcWrapper(wrapper);
    recordStartRegisteredId(sessionId, wrapper.sessionId);
    return { session: wrapper, realSessionId: wrapper.sessionId };
  })();
  locks.set(sessionId, starting);
  try {
    return await starting;
  } finally {
    if (locks.get(sessionId) === starting) locks.delete(sessionId);
    forgetStartRegisteredId(sessionId);
    finishStartingSession();
  }
}

/** Re-keys the live wrapper in the registry when omp forks to a new session id. */
function rekeyOmpWrapper(wrapper: OmpAgentSessionWrapper, prevId: string, nextId: string, file: string): void {
  const registry = getRegistry();
  if (registry.get(prevId) === wrapper) registry.delete(prevId);
  registry.set(nextId, wrapper);
  if (file) rememberOmpSessionFile(wrapper, file);
}

/** The session list resolves a path from this cache, so omp's first report of its file is kept. */
function rememberOmpSessionFile(wrapper: OmpAgentSessionWrapper, file: string): void {
  cacheSessionPath(wrapper.sessionId, file);
  invalidateSessionManagerCache(file);
  invalidateSessionListCache();
}
