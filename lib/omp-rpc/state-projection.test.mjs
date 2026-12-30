import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  projectSessionState,
  projectSessionStats,
  projectAvailableCommands,
  projectTools,
  projectLastAssistantText,
  projectAbortQueue,
  projectBashResult,
  joinSystemPrompt,
  OMP_COMMAND_SOURCE_MAP,
} = await jiti.import("./state-projection.ts");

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

/** The state omp leaves out when nothing has happened in the session yet. */
const SPARSE = {
  sessionId: "s1",
  isStreaming: false,
  isCompacting: false,
  hasPendingAsyncWork: false,
  autoCompactionEnabled: false,
  messageCount: 0,
  queuedMessageCount: 0,
};

const FULL = {
  ...SPARSE,
  sessionId: "s7",
  sessionFile: "/tmp/s7.jsonl",
  isStreaming: true,
  isCompacting: true,
  hasPendingAsyncWork: true,
  autoCompactionEnabled: true,
  messageCount: 3,
  queuedMessageCount: 1,
  queuedMessages: { steering: ["a"], followUp: ["b"], liveSteered: 0 },
  contextUsage: { tokens: 9, contextWindow: 10, percent: 90 },
  systemPrompt: ["one", "two"],
  thinkingLevel: "max",
  model: MODEL,
  dumpTools: [{ name: "bash", description: "Run a command", parameters: {} }],
};

test("get_state carries the session, run flags and queue", () => {
  const state = projectSessionState(structuredClone(FULL));
  assert.equal(state.sessionId, "s7");
  assert.equal(state.sessionFile, "/tmp/s7.jsonl");
  assert.equal(state.isStreaming, true);
  assert.equal(state.isPromptRunning, false);
  assert.equal(state.isBashRunning, false);
  assert.equal(state.isCompacting, true);
  assert.equal(state.autoCompactionEnabled, true);
  assert.equal(state.messageCount, 3);
  assert.equal(state.pendingMessageCount, 1);
  assert.deepEqual(state.queuedMessages, { steering: ["a"], followUp: ["b"] });
  assert.equal(state.thinkingLevel, "max");

  const withRunExtras = projectSessionState(
    { ...structuredClone(SPARSE), isStreaming: false, hasPendingAsyncWork: false },
    { isPromptRunning: true, isBashRunning: true },
  );
  assert.equal(withRunExtras.isPromptRunning, true);
  assert.equal(withRunExtras.isBashRunning, true);
});

test("get_state names the model as the page expects", () => {
  assert.deepEqual(projectSessionState(structuredClone(FULL)).model, { id: "mock-1", provider: "mock" });
  assert.equal(projectSessionState(structuredClone(SPARSE)).model, undefined);
});

test("get_state maps context usage and null when omp has none", () => {
  assert.deepEqual(projectSessionState(structuredClone(FULL)).contextUsage, { percent: 90, contextWindow: 10, tokens: 9 });
  assert.equal(projectSessionState(structuredClone(SPARSE)).contextUsage, null);
});

test("get_state joins the prompt lines and reads defaults from a sparse snapshot", () => {
  const state = projectSessionState(structuredClone(FULL));
  assert.equal(state.systemPrompt, "one\n\ntwo");
  const sparse = projectSessionState({ ...structuredClone(SPARSE), sessionFile: undefined, systemPrompt: "plain text", thinkingLevel: undefined, queuedMessages: undefined });
  assert.equal(sparse.systemPrompt, "plain text");
  assert.equal(sparse.thinkingLevel, "off");
  assert.equal(sparse.sessionFile, "");
  assert.deepEqual(sparse.queuedMessages, { steering: [], followUp: [] });
  assert.equal(sparse.totalActiveMs, 0);
  assert.equal(sparse.autoRetryEnabled, false);
});

test("get_state reads a snapshot with nothing but a session id", () => {
  const state = projectSessionState({ sessionId: "s1" });
  assert.equal(state.isStreaming, false);
  assert.equal(state.pendingMessageCount, 0);
  assert.deepEqual(state.queuedMessages, { steering: [], followUp: [] });
  assert.deepEqual(state.extensionStatuses, []);
  assert.deepEqual(state.extensionWidgets, []);
  assert.equal(state.extensionFooter, null);
  assert.equal(state.extensionHeader, null);
});

test("get_state takes the values omp keeps outside its snapshot from extras", () => {
  const state = projectSessionState(structuredClone(SPARSE), {
    autoRetryEnabled: true,
    messageCount: 99,
    totalActiveMs: 1234,
    extensionStatuses: [{ key: "k", text: "t" }],
    extensionWidgets: [{ key: "w", lines: ["l"], placement: "belowEditor" }],
    extensionFooter: ["f"],
    extensionHeader: ["h"],
  });
  assert.equal(state.messageCount, 99);
  assert.equal(state.autoRetryEnabled, true);
  assert.equal(state.totalActiveMs, 1234);
  assert.deepEqual(state.extensionStatuses, [{ key: "k", text: "t" }]);
  assert.deepEqual(state.extensionWidgets, [{ key: "w", lines: ["l"], placement: "belowEditor" }]);
  assert.deepEqual(state.extensionFooter, ["f"]);
  assert.deepEqual(state.extensionHeader, ["h"]);
});

const STATS = {
  sessionId: "s1",
  sessionFile: "/tmp/s1.jsonl",
  userMessages: 2,
  assistantMessages: 2,
  toolCalls: 3,
  toolResults: 3,
  totalMessages: 10,
  tokens: { input: 10, output: 20, reasoning: 5, cacheRead: 30, cacheWrite: 40, total: 100 },
  premiumRequests: 0,
  cost: 0.25,
  contextUsage: { tokens: 100, contextWindow: 200, percent: 50 },
};

test("get_session_stats drops the reasoning count the page has no field for", () => {
  const stats = projectSessionStats(structuredClone(STATS), { sessionName: "Trip", totalActiveMs: 500 });
  assert.equal(stats.sessionId, "s1");
  assert.equal(stats.sessionName, "Trip");
  assert.equal(stats.totalActiveMs, 500);
  assert.equal(stats.userMessages, 2);
  assert.equal(stats.toolCalls, 3);
  assert.equal(stats.totalMessages, 10);
  assert.equal(stats.cost, 0.25);
  assert.deepEqual(stats.tokens, { input: 10, output: 20, cacheRead: 30, cacheWrite: 40, total: 100 });
  assert.deepEqual(stats.contextUsage, { percent: 50, contextWindow: 200, tokens: 100 });
});

test("get_session_stats leaves out what it does not know", () => {
  const stats = projectSessionStats(structuredClone(STATS));
  assert.equal(stats.sessionName, undefined);
  assert.equal(stats.totalActiveMs, undefined);
  const bare = projectSessionStats({ sessionId: "s1", userMessages: 1, assistantMessages: 0, toolCalls: 0, toolResults: 0, totalMessages: 1, cost: 0 });
  assert.equal(bare.tokens.total, 0);
  assert.equal(bare.tokens.input, 0);
  assert.equal(bare.contextUsage, undefined);
});

function stateWith(overrides) {
  return { ...structuredClone(SPARSE), ...overrides };
}

test("get_session_stats falls back to the token sum when omp reports no total", () => {
  const stats = projectSessionStats({
    sessionId: "s1",
    userMessages: 1,
    assistantMessages: 1,
    toolCalls: 0,
    toolResults: 0,
    totalMessages: 2,
    cost: 0,
    tokens: { input: 1, output: 2, reasoning: 4, cacheRead: 4, cacheWrite: 8, total: 0 },
  });
  assert.equal(stats.tokens.total, 15);
});

test("commands map onto the three groups the palette shows, and built-ins are left out", () => {
  const commands = projectAvailableCommands([
    { name: "security", description: "Audit", source: "builtin" },
    { name: "my-ext", description: "Extension", source: "extension" },
    { name: "skill:copy", description: "Skill", source: "skill" },
    { name: "review", description: "Template", source: "custom" },
    { name: "notes.md", description: "File", source: "file" },
    { name: "docs", description: "Mcp", source: "mcp_prompt" },
    { name: "mystery" },
  ]);
  assert.deepEqual(commands.commands.map((command) => [command.name, command.source]), [
    ["my-ext", "extension"],
    ["skill:copy", "skill"],
    ["review", "prompt"],
    ["notes.md", "prompt"],
    ["docs", "prompt"],
    ["mystery", "prompt"],
  ]);
  assert.equal(commands.commands[0].description, "Extension");
  assert.deepEqual(commands.commands[0].sourceInfo, { path: "omp:my-ext", source: "omp", scope: "user", origin: "top-level" });
  assert.equal(commands.commands[1].description, "Skill");
  assert.deepEqual(projectAvailableCommands(null).commands, []);
  assert.deepEqual(projectAvailableCommands(undefined).commands, []);
});

test("the command source map covers every omp source", () => {
  assert.deepEqual({ ...OMP_COMMAND_SOURCE_MAP }, {
    builtin: null,
    extension: "extension",
    skill: "skill",
    custom: "prompt",
    file: "prompt",
    mcp_prompt: "prompt",
  });
});

test("get_tools projects the tool dump omp puts in its state", () => {
  assert.deepEqual(projectTools({ dumpTools: [{ name: "read", description: "Read", parameters: { type: "object" } }, { name: "bash", description: "Run" }] }), [
    { name: "read", description: "Read", parameters: { type: "object" } },
    { name: "bash", description: "Run", parameters: undefined },
  ]);
  assert.deepEqual(projectTools({}), []);
});

test("abort gives the cleared queue back, and null when it cleared nothing", () => {
  assert.deepEqual(projectAbortQueue({ steering: ["s"], followUp: ["f"], imagesDropped: 1, truncated: false }), { steering: ["s"], followUp: ["f"] });
  assert.deepEqual(projectAbortQueue({ steering: ["s"] }), { steering: ["s"], followUp: [] });
  assert.equal(projectAbortQueue({ steering: [], followUp: [] }), null);
  assert.equal(projectAbortQueue(null), null);
  assert.equal(projectAbortQueue(undefined), null);
});

test("bash reports the output and flags the page reads", () => {
  assert.deepEqual(projectBashResult({ output: "hi", exitCode: 0, cancelled: false, truncated: true, artifactId: "a1", workingDir: "/tmp" }), {
    output: "hi",
    exitCode: 0,
    cancelled: false,
    truncated: true,
  });
  assert.deepEqual(projectBashResult(null), { output: "", exitCode: undefined, cancelled: false, truncated: false });
});

test("the last assistant text is wrapped in the object the page reads", () => {
  assert.deepEqual(projectLastAssistantText("hello"), { text: "hello" });
  assert.deepEqual(projectLastAssistantText(undefined), { text: "" });
});

test("the system prompt joins its lines, and passes a string through", () => {
  assert.equal(joinSystemPrompt(["a", "b"]), "a\n\nb");
  assert.equal(joinSystemPrompt("a"), "a");
  assert.equal(joinSystemPrompt(undefined), "");
  assert.equal(joinSystemPrompt(null), "");
});