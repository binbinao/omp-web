import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OmpSession } = await jiti.import("./omp-session.ts");
const { OmpRpcError } = await jiti.import("./transport.ts");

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

/** A transport that answers like omp, with the frames a test pushes in by hand. */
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

function commandNames(transport) {
  return transport.sent.map((entry) => entry.command);
}

/** The events that end a turn, which omp reports only through its prompt_result. */
function turnEndTypes(events) {
  return events
    .filter(
      (event) =>
        event.type === "agent_settled" ||
        event.type === "prompt_done" ||
        event.type === "prompt_error",
    )
    .map((event) => event.type);
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Opens a session on a fake transport and returns it with the page-side event log. */
function openSession(transport, options = {}) {
  const session = new OmpSession({ cwd: "/tmp/project", transport, ...options });
  const events = [];
  session.onEvent((event) => events.push(event));
  return { session, events };
}

function hasNote(session, text) {
  return session.diagnostics().some((note) => note.includes(text));
}

async function refuse(session, command, expected) {
  await assert.rejects(() => session.send(command), (error) => {
    assert.equal(error.refusal, true);
    assert.equal(error.status, 400);
    assert.match(error.message, expected);
    return true;
  });
}

// -- startup ----------------------------------------------------------------

test("start() applies the switches the page needs, then reads state once", async () => {
  const transport = new FakeTransport({ results: { get_state: sessionState() } });
  const { session } = openSession(transport, {
    clientSessionId: "web-1",
    sessionFile: "/tmp/piweb/old.jsonl",
    model: { provider: "mock", modelId: "mock-1" },
    thinkingLevel: "max",
  });
  assert.equal(session.running, false);
  assert.equal(session.isAlive(), false);
  await session.start();
  assert.deepEqual(commandNames(transport), [
    "set_event_filter",
    "switch_session",
    "set_model",
    "set_thinking_level",
    "get_state",
  ]);
  assert.deepEqual(transport.sent[0].params, { events: null, messageUpdates: "full" });
  assert.deepEqual(transport.sent[1].params, { sessionPath: "/tmp/piweb/old.jsonl" });
  assert.deepEqual(transport.sent[2].params, { provider: "mock", modelId: "mock-1" });
  assert.deepEqual(transport.sent[3].params, { level: "max" });
  // `running` means a turn in progress: the idle state just read says no.
  assert.equal(session.running, false);
  assert.equal(session.isAlive(), true);
  assert.equal(session.sessionId, "s1");
  assert.equal(session.sessionFile, "/tmp/piweb/s1.jsonl");
  assert.equal(session.sessionName, "First session");
});

test("a session with nothing to switch to leaves the omp defaults alone", async () => {
  const transport = new FakeTransport({
    results: { get_state: sessionState({ sessionFile: undefined }) },
  });
  const { session } = openSession(transport, { clientSessionId: "web-2" });
  await session.start();
  assert.deepEqual(commandNames(transport), ["set_event_filter", "get_state"]);
  assert.equal(session.sessionFile, undefined);
});

// -- the browser boundary ---------------------------------------------------

test("readAgentState() answers with the state the page renders", async () => {
  const transport = new FakeTransport({
    results: { get_state: sessionState({ isStreaming: true, messageCount: 3 }) },
  });
  const { session } = openSession(transport);
  await session.start();
  const projected = await session.readAgentState();
  assert.equal(projected.sessionId, "s1");
  assert.equal(projected.isStreaming, true);
  assert.equal(projected.messageCount, 3);
  assert.deepEqual(projected.extensionStatuses, []);
  assert.deepEqual(projected.extensionWidgets, []);
});

test("a command omp has no counterpart for is refused the way the routes refuse it", async () => {
  const transport = new FakeTransport();
  const { session } = openSession(transport);
  await session.start();
  transport.sent.length = 0;
  await refuse(session, { type: "clone", sessionId: "s1" }, /Unsupported command: clone/);
  await refuse(session, { type: "teleport" }, /Unsupported command: teleport/);
  assert.deepEqual(commandNames(transport), []);
});

// -- a run ------------------------------------------------------------------

test("a prompt answers at once and its run settles on the prompt_result", async () => {
  const transport = new FakeTransport({ results: { prompt: { agentInvoked: true } } });
  const { session, events } = openSession(transport);
  await session.start();
  const ack = await session.send({ type: "prompt", message: "hello" });
  assert.deepEqual(ack, { agentInvoked: true });
  const runId = transport.sent.at(-1).id;
  assert.match(runId, /^web-run-/);
  assert.equal(session.isStreaming(), false);

  transport.frame({ type: "agent_start" });
  assert.equal(session.isStreaming(), true);
  transport.frame({ type: "message_start", message: { role: "assistant" } });
  transport.frame({
    type: "message_update",
    message: { role: "assistant", content: [{ type: "text", text: "hi" }] },
  });
  assert.deepEqual(session.streamingMessage(), {
    role: "assistant",
    content: [{ type: "text", text: "hi" }],
  });

  // agent_end stops the streaming mark; the run is not over until its prompt_result.
  transport.frame({ type: "agent_end" });
  assert.equal(session.isStreaming(), false);
  assert.deepEqual(turnEndTypes(events), []);

  transport.settleRun(runId, {
    type: "prompt_result",
    id: runId,
    agentInvoked: true,
    status: "completed",
    sessionSettled: true,
  });
  await flush();
  assert.deepEqual(turnEndTypes(events), ["agent_settled", "prompt_done"]);
  assert.equal(session.streamingMessage(), null);
  assert.equal(session.isStreaming(), false);
});

for (const [status, expected] of [
  ["completed", ["agent_settled", "prompt_done"]],
  ["aborted", ["agent_settled", "prompt_done"]],
  ["error", ["prompt_error", "prompt_done"]],
]) {
  test("a " + status + " prompt_result ends the turn once", async () => {
    const transport = new FakeTransport({ results: { prompt: { agentInvoked: true } } });
    const { session, events } = openSession(transport);
    await session.start();
    await session.send({ type: "prompt", message: "hello" });
    const runId = transport.sent.at(-1).id;
    transport.settleRun(runId, { type: "prompt_result", id: runId, status, sessionSettled: true });
    await flush();
    assert.deepEqual(turnEndTypes(events), expected);
  });
}

test("a prompt omp answers itself still ends the turn for the page", async () => {
  const transport = new FakeTransport({ results: { prompt: { agentInvoked: false } } });
  const { session, events } = openSession(transport);
  await session.start();
  const ack = await session.send({ type: "prompt", message: "/help" });
  assert.equal(ack.agentInvoked, false);
  assert.deepEqual(turnEndTypes(events), ["agent_settled", "prompt_done"]);
});

// -- extension UI -----------------------------------------------------------

test("an extension UI request is offered to the page and its answer is passed back", async () => {
  const transport = new FakeTransport();
  const { session, events } = openSession(transport);
  await session.start();
  transport.frame({
    type: "extension_ui_request",
    id: "ui-1",
    method: "confirm",
    title: "Run it?",
    message: "Start the run",
  });
  assert.deepEqual(session.pendingExtensionUiIds(), ["ui-1"]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "extension_ui_request");
  assert.equal(events[0].method, "confirm");
  const ack = await session.send({ type: "extension_ui_response", id: "ui-1", confirmed: true });
  assert.deepEqual(ack, { ok: true });
  assert.deepEqual(transport.controls, [{ type: "extension_ui_response", id: "ui-1", confirmed: true }]);
  assert.deepEqual(session.pendingExtensionUiIds(), []);
});

test("a method the page has no card for is answered cancelled, not left hanging", async () => {
  const transport = new FakeTransport();
  const { session, events } = openSession(transport);
  await session.start();
  transport.frame({
    type: "extension_ui_request",
    id: "ui-9",
    method: "open_url",
    url: "https://example.test",
  });
  assert.deepEqual(events, []);
  assert.deepEqual(transport.controls, [{ type: "extension_ui_response", id: "ui-9", cancelled: true }]);
  assert.deepEqual(session.pendingExtensionUiIds(), []);
  assert.ok(hasNote(session, "open_url"));
});

test("a cancel frame closes the card the page was showing", async () => {
  const transport = new FakeTransport();
  const { session, events } = openSession(transport);
  await session.start();
  transport.frame({
    type: "extension_ui_request",
    id: "ui-2",
    method: "select",
    title: "Pick one",
    options: ["a", "b"],
  });
  assert.deepEqual(session.pendingExtensionUiIds(), ["ui-2"]);
  transport.frame({ type: "extension_ui_request", id: "ui-2", method: "cancel" });
  assert.deepEqual(session.pendingExtensionUiIds(), []);
  assert.equal(events.at(-1).type, "extension_ui_closed");
  assert.equal(events.at(-1).id, "ui-2");
});

test("status and widget requests become display state the next state read carries", async () => {
  const transport = new FakeTransport({ results: { get_state: sessionState() } });
  const { session } = openSession(transport);
  await session.start();
  transport.frame({
    type: "extension_ui_request",
    id: "ui-3",
    method: "setStatus",
    statusKey: "lint",
    statusText: "clean",
  });
  transport.frame({
    type: "extension_ui_request",
    id: "ui-4",
    method: "setWidget",
    widgetKey: "todo",
    widgetLines: ["one"],
    widgetPlacement: "belowEditor",
  });
  const projected = await session.readAgentState();
  assert.deepEqual(projected.extensionStatuses, [{ key: "lint", text: "clean" }]);
  assert.deepEqual(projected.extensionWidgets, [
    { key: "todo", lines: ["one"], placement: "belowEditor" },
  ]);

  transport.frame({
    type: "extension_ui_request",
    id: "ui-3b",
    method: "setStatus",
    statusKey: "lint",
  });
  transport.frame({
    type: "extension_ui_request",
    id: "ui-4b",
    method: "setWidget",
    widgetKey: "todo",
  });
  const cleared = await session.readAgentState();
  assert.deepEqual(cleared.extensionStatuses, []);
  assert.deepEqual(cleared.extensionWidgets, []);
});

// -- frames and lifetime ----------------------------------------------------

test("frames the page reads itself are noted, not invented into agent events", async () => {
  const transport = new FakeTransport();
  const { session, events } = openSession(transport);
  await session.start();
  transport.frame({ type: "config_update" });
  transport.frame({
    type: "available_commands_update",
    commands: [{ name: "review", description: "Review", source: "builtin" }],
  });
  assert.deepEqual(events, []);
  assert.ok(hasNote(session, "config_update"));
  assert.ok(hasNote(session, "available_commands_update"));
});

test("destroy() ends the child and the session stops looking alive", async () => {
  const transport = new FakeTransport({ results: { get_state: sessionState() } });
  const { session } = openSession(transport);
  await session.start();
  assert.equal(session.isAlive(), true);
  await session.destroy();
  assert.equal(session.running, false);
  assert.equal(session.isAlive(), false);
  assert.equal(transport.running, false);
});

test("running follows the child's activity flags, not its existence", async () => {
  const transport = new FakeTransport({
    results: {
      get_state: sessionState({ isStreaming: true }),
    },
  });
  const { session } = openSession(transport);
  await session.start();
  assert.equal(session.running, true);

  const idle = new FakeTransport({ results: { get_state: sessionState() } });
  const { session: quiet } = openSession(idle);
  await quiet.start();
  assert.equal(quiet.running, false);

  const pending = new FakeTransport({
    results: { get_state: sessionState({ hasPendingAsyncWork: true }) },
  });
  const { session: busy } = openSession(pending);
  await busy.start();
  assert.equal(busy.running, true);
});

test("an exit is noted and stops the stream", async () => {
  const transport = new FakeTransport();
  const { session } = openSession(transport);
  await session.start();
  transport.frame({ type: "agent_start" });
  assert.equal(session.isStreaming(), true);
  transport.stderr = "boom";
  transport.emit("exit", { code: 1, signal: null, stderr: "boom" });
  assert.equal(session.isStreaming(), false);
  assert.ok(hasNote(session, "omp exited (1): boom"));
});

test("a prompt that falls back to steer returns queued: true and does not await prompt_result", async () => {
  const transport = new FakeTransport();
  let prompts = 0;
  transport.send = async (command, params, options = {}) => {
    transport.sent.push({ command, params, id: options.id });
    if (command === "prompt") {
      prompts += 1;
      if (prompts === 2) throw new OmpRpcError("response", "Session is already processing");
      return { agentInvoked: true };
    }
    if (command === "steer") return undefined;
    return sessionState();
  };
  const { session } = openSession(transport);
  await session.start();
  const first = await session.send({ type: "prompt", message: "first" });
  assert.deepEqual(first, { agentInvoked: true });
  assert.equal(transport.runs.size, 1);

  const second = await session.send({ type: "prompt", message: "second" });
  assert.deepEqual(second, { queued: true });
  assert.equal(transport.sent.at(-1).command, "steer");
  assert.equal(transport.runs.size, 1, "steer must not register a pending prompt_result wait");
});

test("an unexpected exit clears active runs and emits session_ended", async () => {
  const transport = new FakeTransport({
    results: { get_state: sessionState(), prompt: { agentInvoked: true } },
  });
  const { session, events } = openSession(transport);
  await session.start();
  await session.send({ type: "prompt", message: "hello" });
  transport.frame({ type: "extension_ui_request", id: "ui-1", method: "confirm", title: "Confirm", message: "?" });
  assert.equal(session.activeRunCount(), 1);
  assert.deepEqual(session.pendingExtensionUiIds(), ["ui-1"]);

  transport.running = false;
  transport.emit("exit", { code: 137, signal: "SIGKILL", stderr: "" });
  assert.equal(session.activeRunCount(), 0);
  assert.deepEqual(session.pendingExtensionUiIds(), []);
  assert.equal(session.isAlive(), false);
  assert.deepEqual(events.at(-1), { type: "session_ended", sessionId: "s1" });
});

test("readAgentState keeps isPromptRunning true between turns and does not treat hasPendingAsyncWork as bash", async () => {
  const transport = new FakeTransport({
    results: {
      get_state: sessionState({ isStreaming: false, hasPendingAsyncWork: true }),
      prompt: { agentInvoked: true },
    },
  });
  const { session } = openSession(transport);
  await session.start();
  await session.send({ type: "prompt", message: "hello" });

  const state = await session.readAgentState();
  assert.equal(state.isStreaming, false);
  assert.equal(state.isPromptRunning, true);
  assert.equal(state.isBashRunning, false);
});

test("agentInvoked: false does not end an already-active run prematurely", async () => {
  const transport = new FakeTransport();
  let prompts = 0;
  transport.send = async (command, params, options = {}) => {
    transport.sent.push({ command, params, id: options.id });
    if (command === "prompt") {
      prompts += 1;
      return prompts === 1 ? { agentInvoked: true } : { agentInvoked: false };
    }
    return sessionState();
  };
  const { session, events } = openSession(transport);
  await session.start();
  await session.send({ type: "prompt", message: "first" });
  transport.frame({ type: "agent_start" });
  assert.equal(session.isStreaming(), true);

  const ack = await session.send({ type: "prompt", message: "/help" });
  assert.equal(ack.agentInvoked, false);
  assert.equal(session.isStreaming(), true);
  assert.equal(session.activeRunCount(), 1);
  assert.deepEqual(turnEndTypes(events), []);
});

test("prompt_result with sessionSettled: false defers agent_settled until session_settled arrives", async () => {
  const transport = new FakeTransport({
    results: { get_state: sessionState(), prompt: { agentInvoked: true } },
  });
  const { session, events } = openSession(transport);
  await session.start();
  await session.send({ type: "prompt", message: "hello" });
  const runId = transport.sent.at(-1).id;

  transport.settleRun(runId, {
    type: "prompt_result",
    id: runId,
    agentInvoked: true,
    status: "completed",
    sessionSettled: false,
  });
  await flush();
  assert.deepEqual(turnEndTypes(events), ["prompt_done"]);

  transport.frame({ type: "session_settled" });
  assert.deepEqual(turnEndTypes(events), ["prompt_done", "agent_settled"]);
  assert.equal(hasNote(session, "dropped frame session_settled"), false);
});

test("fork refreshes state and returns newSessionId when not cancelled", async () => {
  const transport = new FakeTransport();
  let forked = false;
  transport.send = async (command, params, options = {}) => {
    transport.sent.push({ command, params, id: options.id });
    if (command === "fork") {
      if (params?.entryId === "cancel-me") return { cancelled: true };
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
  const { session } = openSession(transport);
  await session.start();
  assert.equal(session.sessionId, "s1");

  const cancelled = await session.send({ type: "fork", entryId: "cancel-me" });
  assert.deepEqual(cancelled, { cancelled: true });
  assert.equal(session.sessionId, "s1");

  const res = await session.send({ type: "fork", entryId: "e1" });
  assert.deepEqual(res, { cancelled: false, newSessionId: "s2" });
  assert.equal(session.sessionId, "s2");
  assert.equal(session.sessionFile, "/tmp/piweb/s2.jsonl");
});





