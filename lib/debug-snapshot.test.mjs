import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const testAgentDir = await mkdtemp(join(tmpdir(), "omp-web-debug-snapshot-agent-"));
process.env.PI_CODING_AGENT_DIR = testAgentDir;
after(async () => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  await rm(testAgentDir, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { buildDebugSnapshot } = await jiti.import("./debug-snapshot.ts");
const { createAgentEventStream } = await jiti.import("./agent-event-stream.ts");
const { SESSION_IDLE_TIMEOUT_MS } = await jiti.import("./rpc-manager.ts");
const { registerSessionLivenessProvider } = await jiti.import("./session-liveness.ts");
const { AGENT_EVENT_HEARTBEAT_MS } = await jiti.import("./agent-event-wire.ts");

const NOW = 10_000_000;
const SESSION_FILE = "/private/path/debug-a.jsonl";

function makeWrapper(sessionId, { sessionFile = null, alive = true, running = false } = {}) {
  return {
    runtime: "omp",
    sessionId,
    sessionFile,
    isAlive: () => alive,
    isRunning: () => running,
    getDebugSnapshot: () => ({
      sessionId,
      state: alive ? "alive" : "closing",
      stale: false,
      subagent: false,
      chatOnly: false,
      createdAt: NOW,
      startedAt: NOW,
      closingAt: alive ? null : NOW,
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
      idle: { timeoutMs: SESSION_IDLE_TIMEOUT_MS, nextCheckAt: NOW + SESSION_IDLE_TIMEOUT_MS, lastResetAt: NOW, forcedByStop: false },
      awaitingInput: false,
      pendingUiRequests: 0,
      customUis: 0,
      eventListeners: 0,
      lastEvent: null,
      lastCommand: null,
    }),
  };
}

function swapGlobal(t, key, value) {
  const previous = globalThis[key];
  globalThis[key] = value;
  t.after(() => { globalThis[key] = previous; });
}

function openStream(t, sessionId, holder, { connect = true, client = {} } = {}) {
  const abortController = new AbortController();
  const stream = createAgentEventStream(
    new Request("http://localhost/events", { signal: abortController.signal }),
    sessionId,
    connect
      ? Promise.resolve({ isStreaming: false, streamingMessage: undefined, onEvent: () => () => {} })
      : new Promise(() => {}),
    holder === undefined ? undefined : { holder, ...client },
  );
  const reader = stream.getReader();
  t.after(() => abortController.abort());
  return reader;
}

async function serverWithState(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const wrapperA = makeWrapper("debug-a", { sessionFile: SESSION_FILE });
  swapGlobal(t, "__piSessions", new Map([
    ["debug-a", wrapperA],
    ["debug-stale", { isAlive: () => false, isRunning: () => false }],
  ]));
  const pending = Promise.resolve();
  swapGlobal(t, "__piStartLocks", new Map([["__new__debug", pending], ["debug-a", pending]]));
  swapGlobal(t, "__piStartRegisteredIds", undefined);
  swapGlobal(t, "__ompWebTerminals", new Map(["terminal-1", "terminal-2"].map((id) => [id, { listeners: new Set([() => {}]), exited: false, cleanupAt: null }])));
  swapGlobal(t, Symbol.for("omp-web:file-watch-streams"), new Set([{}, {}]));
  swapGlobal(t, Symbol.for("omp-web:page-streams"), new Set([
    { kind: "terminal", holder: "page-1", address: "192.168.1.20", client: "Safari · iOS" },
    { kind: "file-watch", holder: "page-1", address: "192.168.1.20", client: "Safari · iOS" },
    { kind: "file-watch", holder: "page-9", address: "10.0.0.5", client: "Firefox · Linux" },
  ]));

  const asked = [];
  const provider = (name, sessionId, isActive, sessionFile) => t.after(registerSessionLivenessProvider({
    name,
    sessionId,
    ...(sessionFile ? { sessionFile } : {}),
    isActive: () => {
      asked.push(name);
      return isActive();
    },
  }));
  provider("by-id", "debug-a", () => true);
  provider("by-file", "debug-a-alias", () => false, SESSION_FILE);

  const connectedReader = openStream(t, "debug-a", "page-1", { client: { address: "192.168.1.20", client: "Safari · iOS" } });
  await connectedReader.read();
  await connectedReader.read();
  openStream(t, "debug-stream-only", undefined, { connect: false });
  return { asked };
}

test("the global layer and one summary per session with a wrapper or a stream", async (t) => {
  const { asked } = await serverWithState(t);
  const snapshot = buildDebugSnapshot(null, NOW);

  assert.equal(snapshot.now, NOW);
  assert.equal(snapshot.session, null);
  assert.ok(snapshot.server.startedAt <= NOW && snapshot.server.startedAt > NOW - (process.uptime() + 60) * 1000);
  assert.deepEqual({ ...snapshot.server, startedAt: 0 }, {
    startedAt: 0,
    idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
    heartbeatMs: AGENT_EVENT_HEARTBEAT_MS,
    wrappers: { alive: 1, closing: 1, starting: 1 },
    eventStreams: { total: 2 },
    sseTotal: 5,
    pages: [
      { holder: "page-1", address: "192.168.1.20", client: "Safari · iOS", agent: 1, terminal: 1, fileWatch: 1 },
      { holder: null, address: null, client: null, agent: 1, terminal: 0, fileWatch: 0 },
      { holder: "page-9", address: "10.0.0.5", client: "Firefox · Linux", agent: 0, terminal: 0, fileWatch: 1 },
    ],
    fileWatches: 2,
    terminals: { count: 2, listeners: 2, detached: 0, exited: 0, nextCleanupAt: null },
  });

  const summaries = new Map(snapshot.sessions.map((summary) => [summary.sessionId, summary]));
  assert.deepEqual([...summaries.keys()], ["debug-a", "debug-stale", "debug-stream-only"]);
  assert.deepEqual(summaries.get("debug-a"), {
    sessionId: "debug-a",
    state: "alive",
    running: false,
    awaitingInput: false,
    subagent: false,
    eventStreams: 1,
    providers: 2,
    nextIdleCheckAt: NOW + SESSION_IDLE_TIMEOUT_MS,
    forcedByStop: false,
    starts: 0,
  });
  assert.equal(summaries.get("debug-stale").state, "closing");
  assert.equal(summaries.get("debug-stream-only").state, "none");
  assert.equal(summaries.get("debug-stream-only").eventStreams, 1);

  assert.deepEqual(asked, [], "a summary asks no extension provider");
  assert.doesNotMatch(JSON.stringify(snapshot), /private\/path/);
});

test("a fresh composer's start whose wrapper is registered under omp's id counts once, as alive", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const wrapper = makeWrapper("debug-new-real");
  swapGlobal(t, "__piSessions", new Map([["debug-new-real", wrapper]]));
  swapGlobal(t, "__piStartLocks", new Map([["__new__debug", Promise.resolve()]]));
  swapGlobal(t, "__piStartRegisteredIds", new Map([["__new__debug", "debug-new-real"]]));

  const snapshot = buildDebugSnapshot("debug-new-real", NOW);
  assert.deepEqual(snapshot.server.wrappers, { alive: 1, closing: 0, starting: 0 });
  assert.equal(snapshot.session.starting, false);
  assert.equal(snapshot.session.wrapper.state, "alive");

  swapGlobal(t, "__piStartRegisteredIds", new Map());
  swapGlobal(t, "__piSessions", new Map());
  assert.deepEqual(buildDebugSnapshot(null, NOW).server.wrappers, { alive: 0, closing: 0, starting: 1 });
});

test("the selected session's detail: its wrapper, providers asked, streams and empty subagents/mcp", async (t) => {
  const { asked } = await serverWithState(t);
  const { session } = buildDebugSnapshot("debug-a", NOW);

  assert.equal(session.sessionId, "debug-a");
  assert.equal(session.wrapper.sessionId, "debug-a");
  assert.equal(session.wrapper.idle.nextCheckAt, NOW + SESSION_IDLE_TIMEOUT_MS);
  assert.equal(session.lifecycle, null);
  assert.equal(session.starting, false);
  assert.equal("leases" in session, false);
  assert.deepEqual(session.providers, [
    { name: "by-id", active: true, byFile: false },
    { name: "by-file", active: false, byFile: true },
  ]);
  assert.deepEqual(asked, ["by-id", "by-file"]);
  assert.deepEqual(session.eventStreams, [
    { holder: "page-1", address: "192.168.1.20", client: "Safari · iOS", openedAt: NOW, connectedAt: NOW, lastWriteAt: NOW, droppedEvents: 0, queuedBytes: 0 },
  ]);
  assert.deepEqual(session.subagents, { active: false, runs: [], notifications: [] });
  assert.equal(session.mcp, null);
});

test("a session the server holds nothing for gets an empty detail", async (t) => {
  await serverWithState(t);
  const snapshot = buildDebugSnapshot("debug-unknown", NOW);
  assert.deepEqual(snapshot.session, {
    sessionId: "debug-unknown",
    wrapper: null,
    lifecycle: null,
    starting: false,
    providers: [],
    eventStreams: [],
    subagents: { active: false, runs: [], notifications: [] },
    mcp: null,
  });
  assert.ok(!snapshot.sessions.some((summary) => summary.sessionId === "debug-unknown"));
});

test("a source that throws reads as empty and the rest still answers", async (t) => {
  await serverWithState(t);
  swapGlobal(t, "__ompWebTerminals", new Map([["terminal-1", { get listeners() { throw new Error("record broken"); } }]]));

  const snapshot = buildDebugSnapshot("debug-a", NOW);
  assert.deepEqual(snapshot.server.terminals, { count: 0, listeners: 0, detached: 0, exited: 0, nextCleanupAt: null });
  assert.equal(snapshot.session.mcp, null);
  assert.deepEqual(snapshot.session.subagents, { active: false, runs: [], notifications: [] });
  assert.equal(snapshot.session.wrapper.sessionId, "debug-a");
  assert.equal(snapshot.server.wrappers.alive, 1);
  assert.equal(snapshot.sessions.length, 3);
});
