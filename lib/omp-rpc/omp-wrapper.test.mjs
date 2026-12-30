import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OmpAgentSessionWrapper } = await jiti.import("./omp-wrapper.ts");
const { piSession } = await jiti.import("../session-wrapper.ts");
const { invalidateSessionListCache, invalidateSessionPathCache } = await jiti.import("../session-reader.ts");

const MODEL = {
  id: "mock-1",
  provider: "mock",
  name: "Mock",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1/v1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

/** The snapshot omp reports for a session that has not run yet. */
function sessionState(overrides = {}) {
  return {
    sessionId: "s1",
    sessionFile: "/tmp/piweb/s1.jsonl",
    sessionName: "First session",
    isStreaming: false,
    isCompacting: false,
    hasPendingAsyncWork: false,
    autoCompactionEnabled: false,
    messageCount: 0,
    queuedMessageCount: 0,
    thinkingLevel: "medium",
    model: MODEL,
    ...overrides,
  };
}

/** A transport that answers like omp, with the frames and run endings a test pushes in by hand. */
class FakeTransport extends EventEmitter {
  constructor({ results = {} } = {}) {
    super();
    this.results = results;
    this.running = false;
    this.pid = 4242;
    this.stderr = "";
    this.sent = [];
    this.controls = [];
    this.runs = new Map();
  }

  async start() {
    this.running = true;
  }

  async close() {
    this.running = false;
  }

  async send(command, params, options = {}) {
    this.sent.push({ command, params, id: options.id });
    return this.results[command] ?? {};
  }

  writeControl(frame) {
    this.controls.push(frame);
  }

  awaitPromptResult(id) {
    return new Promise((resolve, reject) => {
      this.runs.set(id, { resolve, reject });
    });
  }

  settleRun(id, result) {
    const run = this.runs.get(id);
    this.runs.delete(id);
    run.resolve(result);
  }

  stderrText() {
    return this.stderr;
  }

  /** One frame omp pushes without being asked. */
  frame(frame) {
    this.emit("frame", frame);
  }
}

/** A wrapper whose child is already up, with omp's snapshot already read. */
async function started(options = {}, state = {}) {
  const transport = new FakeTransport({ results: { get_state: sessionState(state) } });
  const wrapper = new OmpAgentSessionWrapper({ sessionId: "web-1", cwd: "/tmp/piweb", transport, ...options });
  await wrapper.waitUntilReady();
  return { wrapper, transport };
}

/** Events as one stream would see them, from the moment it subscribes. */
function collect(wrapper) {
  const events = [];
  wrapper.onEvent((event) => events.push(event));
  return events;
}

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

test("starting adopts omp's session id and file, and reports the file to the caller", async () => {
  const files = [];
  const { wrapper } = await started({ onSessionFile: (file) => files.push(file) });
  assert.equal(wrapper.sessionId, "s1");
  assert.equal(wrapper.sessionFile, "/tmp/piweb/s1.jsonl");
  assert.deepEqual(files, ["/tmp/piweb/s1.jsonl"]);
  assert.equal(wrapper.isAlive(), true);
  assert.equal(wrapper.cwd, "/tmp/piweb");
});

test("a session omp has not written yet reports an empty path, not null", async () => {
  const transport = new FakeTransport({ results: { get_state: sessionState({ sessionId: undefined, sessionFile: undefined }) } });
  const wrapper = new OmpAgentSessionWrapper({ sessionId: "web-2", cwd: "/tmp/piweb", transport });
  await wrapper.waitUntilReady();
  assert.equal(wrapper.sessionFile, "");
  assert.equal(wrapper.sessionId, "web-2");
});

test("a child that cannot start reports omp's own hint, and stays dead", async () => {
  const transport = new FakeTransport();
  transport.stderr = "No default model selected. Set one in ~/.omp/agent/models.yml.";
  transport.start = async () => {
    throw new Error("omp exited before its ready frame (code 1)");
  };
  const wrapper = new OmpAgentSessionWrapper({ sessionId: "web-3", cwd: "/tmp/piweb", transport });
  await assert.rejects(wrapper.waitUntilReady(), /No default model selected/);
  assert.equal(wrapper.isAlive(), false);
  // A failed start leaves the wrapper undestroyed: startRpcSession() destroys it while the error
  // travels to the route, and until then nothing here claims the transcript is over.
  assert.equal(await wrapper.waitUntilDisposed(20), false);
  wrapper.destroy();
  assert.equal(await wrapper.waitUntilDisposed(20), true);
});

test("a prompt keeps the wrapper running until its prompt_result arrives", async () => {
  const { wrapper, transport } = await started();
  const events = collect(wrapper);
  await wrapper.send({ type: "prompt", message: "hello" });
  assert.equal(wrapper.isRunning(), true);
  transport.frame({ type: "agent_start" });
  transport.frame({ type: "message_update", message: { role: "assistant", content: [] } });
  assert.deepEqual(wrapper.streamingMessage, { role: "assistant", content: [] });
  transport.frame({ type: "message_end" });
  assert.equal(wrapper.streamingMessage, undefined);

  // The turn ends here; the run does not. pi-web ends a turn on prompt_done, so this must stay busy.
  transport.frame({ type: "agent_end" });
  assert.equal(wrapper.isRunning(), true);

  transport.settleRun("web-run-1", { type: "prompt_result", id: "web-run-1", status: "completed" });
  await nextTurn();
  assert.equal(wrapper.isRunning(), false);
  assert.equal(events.at(-2).type, "agent_settled");
  assert.equal(events.at(-1).type, "prompt_done");
});

test("a command omp has no counterpart for is refused, and leaves no run behind", async () => {
  const { wrapper } = await started();
  await assert.rejects(wrapper.send({ type: "clone" }), /Unsupported command: clone/);
  assert.equal(wrapper.isRunning(), false);
});

test("a state read comes back in pi-web's shape", async () => {
  const { wrapper } = await started();
  const state = await wrapper.send({ type: "get_state" });
  assert.equal(state.sessionId, "s1");
  assert.equal(state.sessionFile, "/tmp/piweb/s1.jsonl");
  assert.equal(state.thinkingLevel, "medium");
  assert.deepEqual(state.model, { id: "mock-1", provider: "mock" });
});

test("an unanswered card is replayed to a stream that opens later, and stops once answered", async () => {
  const { wrapper, transport } = await started();
  const first = collect(wrapper);
  transport.frame({ type: "extension_ui_request", id: "ui-1", method: "select", title: "Pick a colour", options: ["red", "blue"] });
  assert.deepEqual(first.map((event) => event.id), ["ui-1"]);
  assert.equal(wrapper.isAwaitingInput(), true);

  const late = collect(wrapper);
  assert.deepEqual(late.map((event) => event.id), ["ui-1"]);
  assert.equal(late[0].method, "select");

  await wrapper.send({ type: "extension_ui_response", id: "ui-1", value: "red" });
  assert.equal(wrapper.isAwaitingInput(), false);
  assert.deepEqual(transport.controls.at(-1), { type: "extension_ui_response", id: "ui-1", value: "red" });
  assert.deepEqual(collect(wrapper), []);
  assert.equal(wrapper.getDebugSnapshot().pendingUiRequests, 0);
});

test("a fire-and-forget request reaches the open stream but is never left pending", async () => {
  const { wrapper, transport } = await started();
  const first = collect(wrapper);
  transport.frame({ type: "extension_ui_request", id: "w-1", method: "setWidget", widgetKey: "autoresearch", widgetLines: [] });
  assert.deepEqual(first.map((event) => event.method), ["setWidget"]);
  assert.equal(wrapper.isAwaitingInput(), false);
  assert.equal(wrapper.getDebugSnapshot().pendingUiRequests, 0);
  assert.deepEqual(collect(wrapper), [], "nothing replays it: the page reads widgets back from get_state");
});

test("a startup notice is kept for a page that opens its stream later", async () => {
  const { wrapper } = await started();
  wrapper.addStartupIssue({ type: "warning", message: "omp could not restore the session" });
  const late = collect(wrapper);
  assert.equal(late.length, 1);
  assert.equal(late[0].method, "notify");
  assert.equal(late[0].notifyType, "warning");
  assert.equal(late[0].message, "omp could not restore the session");
});

test("the debug snapshot reports the shapes the panel reads", async () => {
  const { wrapper } = await started();
  const snapshot = wrapper.getDebugSnapshot();
  assert.equal(snapshot.state, "alive");
  assert.equal(snapshot.extensions, "none");
  assert.equal(snapshot.idle.timeoutMs, 0);
  assert.equal(snapshot.run.replacement, null);
  assert.equal(snapshot.eventListeners, 0);
});

test("destroy() closes the transcript once and reports the wrapper as closing", async () => {
  const { wrapper, transport } = await started();
  let destroyed = 0;
  wrapper.onDestroy(() => {
    destroyed += 1;
  });
  wrapper.destroy();
  assert.equal(destroyed, 1);
  assert.equal(wrapper.isAlive(), false);
  assert.equal(transport.running, false);
  assert.equal(await wrapper.waitUntilDisposed(1000), true);
  assert.equal(wrapper.getDebugSnapshot().state, "closing");
  wrapper.destroy();
  assert.equal(destroyed, 1);
});

test("the wrapper exposes only the shared session interface on the omp runtime", async () => {
  const { wrapper } = await started();
  assert.equal(wrapper.runtime, "omp");
  assert.equal(wrapper.liveSessionManager(), undefined);
  assert.equal(wrapper.modelRuntime(), undefined);
  assert.equal(piSession(wrapper), undefined);
});

test("unexpected child exit emits session_ended, invokes onDestroy, and resolves waitUntilDisposed", async () => {
  const { wrapper, transport } = await started();
  const events = collect(wrapper);
  let destroyed = 0;
  wrapper.onDestroy(() => {
    destroyed += 1;
  });
  transport.running = false;
  transport.emit("exit", { code: 1, signal: null, stderr: "crashed" });
  assert.equal(destroyed, 1);
  assert.equal(wrapper.isAlive(), false);
  assert.equal(await wrapper.waitUntilDisposed(50), true);
  assert.equal(events.at(-1).type, "session_ended");
});

test("fork updates wrapper sessionId, sessionFile, and notifies onSessionChanged", async () => {
  const transport = new FakeTransport();
  let forked = false;
  transport.send = async (command, params, options = {}) => {
    transport.sent.push({ command, params, id: options.id });
    if (command === "fork") {
      forked = true;
      return { cancelled: false };
    }
    if (command === "get_state") {
      return forked
        ? sessionState({ sessionId: "s2", sessionFile: "/tmp/piweb/s2.jsonl" })
        : sessionState();
    }
    return {};
  };
  const changed = [];
  const files = [];
  const wrapper = new OmpAgentSessionWrapper({
    sessionId: "web-1",
    cwd: "/tmp/piweb",
    transport,
    onSessionFile: (file) => files.push(file),
    onSessionChanged: (prevId, nextId, file) => changed.push([prevId, nextId, file]),
  });
  await wrapper.waitUntilReady();

  const res = await wrapper.send({ type: "fork", entryId: "e1" });
  assert.deepEqual(res, { cancelled: false, newSessionId: "s2" });
  assert.equal(wrapper.sessionId, "s2");
  assert.equal(wrapper.sessionFile, "/tmp/piweb/s2.jsonl");
  assert.deepEqual(changed, [["s1", "s2", "/tmp/piweb/s2.jsonl"]]);
  assert.deepEqual(files, ["/tmp/piweb/s1.jsonl", "/tmp/piweb/s2.jsonl"]);
});

test("send() expands # session references in prompt messages under omp", async () => {
  const root = mkdtempSync(join(tmpdir(), "omp-ref-send-"));
  const prevRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
  const refId = "01a2b59f-813b-7604-976e-cc588ddce80d";
  process.env.PI_WEB_AGENT_RUNTIME = "omp";
  process.env.PI_CODING_AGENT_DIR = root;
  invalidateSessionListCache();
  invalidateSessionPathCache(refId);

  try {
    const projectDir = join(root, "sessions", "-proj");
    mkdirSync(projectDir, { recursive: true });
    const refFile = join(projectDir, `2026-12-28T00-00-00-000Z_${refId}.jsonl`);
    writeFileSync(refFile, [
      JSON.stringify({ type: "title", v: 1, title: "Prior auth fix", updatedAt: "2026-12-28T00:00:00.000Z" }),
      JSON.stringify({ type: "session", version: 3, id: refId, timestamp: "2026-12-28T00:00:00.000Z", cwd: "/tmp/proj" }),
      JSON.stringify({ type: "message", id: "m1", parentId: null, timestamp: "2026-12-28T00:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "How did we fix OAuth?" }] } }),
      JSON.stringify({ type: "message", id: "m2", parentId: "m1", timestamp: "2026-12-28T00:00:01.000Z", message: { role: "assistant", content: [{ type: "text", text: "We added PKCE verifier persistence." }] } }),
      "",
    ].join("\n"));

    const { wrapper, transport } = await started();
    const sendPromise = wrapper.send({
      type: "prompt",
      message: `Check [Prior auth fix](#session:${refId})`,
    });
    // Wait until prompt is sent to transport, then settle the run.
    while (!transport.sent.some((entry) => entry.command === "prompt")) {
      await nextTurn();
    }
    const promptCall = transport.sent.find((entry) => entry.command === "prompt");
    assert.ok(promptCall, "expected prompt to be sent to transport");
    assert.match(promptCall.params.message, /We added PKCE verifier persistence\./);
    transport.settleRun(promptCall.id, { cancelled: false });
    await sendPromise;
  } finally {
    invalidateSessionPathCache(refId);
    invalidateSessionListCache();
    if (prevRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = prevRuntime;
    if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
    rmSync(root, { recursive: true, force: true });
  }
});
