import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { planBrowserCommand, unsupportedCommandError, OMP_UNSUPPORTED_COMMANDS } = await jiti.import("./command-map.ts");

test("a prompt keeps its message, images and streaming behaviour", () => {
  const plan = planBrowserCommand({
    type: "prompt",
    message: "hi",
    images: [{ type: "image", data: "AAA", mimeType: "image/png" }],
    streamingBehavior: "steer",
  });
  assert.deepEqual(plan, {
    kind: "rpc",
    command: "prompt",
    params: {
      message: "hi",
      images: [{ type: "image", data: "AAA", mimeType: "image/png" }],
      streamingBehavior: "steer",
    },
  });
});

test("steer and follow_up pass their message through", () => {
  assert.deepEqual(planBrowserCommand({ type: "steer", message: "a" }), { kind: "rpc", command: "steer", params: { message: "a" } });
  assert.deepEqual(planBrowserCommand({ type: "follow_up", message: "b" }), { kind: "rpc", command: "follow_up", params: { message: "b" } });
});

test("a bad image shape is refused", () => {
  assert.throws(() => planBrowserCommand({ type: "prompt", message: "x", images: [{ type: "image" }] }), (error) => error.status === 400);
  assert.throws(() => planBrowserCommand({ type: "prompt", message: "x", images: "nope" }), (error) => error.status === 400);
});

test("a bad streaming behaviour is refused", () => {
  assert.throws(() => planBrowserCommand({ type: "prompt", message: "x", streamingBehavior: "later" }), (error) => error.status === 400);
});

test("a missing prompt message is refused", () => {
  assert.throws(() => planBrowserCommand({ type: "prompt" }), (error) => error.status === 400);
});

test("stop restores the queue, which is what omp-web returns to its composer", () => {
  assert.deepEqual(planBrowserCommand({ type: "abort" }), { kind: "rpc", command: "abort_and_restore_queue", projection: "abort-queue" });
});

test("state, stats, commands and the tool list name their projection", () => {
  assert.equal(planBrowserCommand({ type: "get_state" }).projection, "session-state");
  assert.equal(planBrowserCommand({ type: "get_session_stats" }).projection, "session-stats");
  assert.deepEqual(planBrowserCommand({ type: "get_commands" }), { kind: "rpc", command: "get_available_commands", projection: "commands" });
  assert.deepEqual(planBrowserCommand({ type: "get_tools" }), { kind: "rpc", command: "get_state", projection: "get-tools" });
  assert.deepEqual(planBrowserCommand({ type: "get_last_assistant_text" }), { kind: "rpc", command: "get_last_assistant_text", projection: "last-assistant-text" });
});

test("set_model needs both halves of a model", () => {
  assert.deepEqual(planBrowserCommand({ type: "set_model", provider: "mock", modelId: "mock-1" }), {
    kind: "rpc",
    command: "set_model",
    params: { provider: "mock", modelId: "mock-1" },
  });
  assert.throws(() => planBrowserCommand({ type: "set_model", provider: "mock" }), (error) => error.status === 400);
});

test("fork may take an entry, fork_branch must", () => {
  assert.deepEqual(planBrowserCommand({ type: "fork" }), { kind: "rpc", command: "fork" });
  assert.deepEqual(planBrowserCommand({ type: "fork", entryId: "e1" }), { kind: "rpc", command: "fork", params: { entryId: "e1" } });
  assert.deepEqual(planBrowserCommand({ type: "fork_branch", entryId: "e1" }), { kind: "rpc", command: "branch", params: { entryId: "e1" } });
  assert.throws(() => planBrowserCommand({ type: "fork_branch" }), (error) => error.status === 400);
});

test("navigate_tree renames omp-web's targetId to omp's entryId", () => {
  assert.deepEqual(planBrowserCommand({ type: "navigate_tree", targetId: "e2" }), {
    kind: "rpc",
    command: "navigate_tree",
    params: { entryId: "e2" },
  });
});

test("a session name is trimmed and cannot be empty", () => {
  assert.deepEqual(planBrowserCommand({ type: "set_session_name", name: "  Trip  " }), {
    kind: "rpc",
    command: "set_session_name",
    params: { name: "Trip" },
  });
  assert.throws(() => planBrowserCommand({ type: "set_session_name", name: "   " }), (error) => error.status === 400);
});

test("compaction carries its custom instructions only when given", () => {
  assert.deepEqual(planBrowserCommand({ type: "compact" }), { kind: "rpc", command: "compact" });
  assert.deepEqual(planBrowserCommand({ type: "compact", customInstructions: "keep code" }), {
    kind: "rpc",
    command: "compact",
    params: { customInstructions: "keep code" },
  });
});

test("the auto switches need a boolean", () => {
  assert.deepEqual(planBrowserCommand({ type: "set_auto_compaction", enabled: false }), {
    kind: "rpc",
    command: "set_auto_compaction",
    params: { enabled: false },
  });
  assert.deepEqual(planBrowserCommand({ type: "set_auto_retry", enabled: true }), {
    kind: "rpc",
    command: "set_auto_retry",
    params: { enabled: true },
  });
  assert.throws(() => planBrowserCommand({ type: "set_auto_compaction", enabled: "yes" }), (error) => error.status === 400);
});

test("bash passes the command, and omp-web's exclude flag only when set", () => {
  assert.deepEqual(planBrowserCommand({ type: "bash", command: "ls" }), { kind: "rpc", command: "bash", params: { command: "ls" } });
  assert.deepEqual(planBrowserCommand({ type: "bash", command: "ls", excludeFromContext: true }), {
    kind: "rpc",
    command: "bash",
    params: { command: "ls", excludeFromContext: true },
  });
  assert.deepEqual(planBrowserCommand({ type: "bash", command: "ls", excludeFromContext: false }), {
    kind: "rpc",
    command: "bash",
    params: { command: "ls" },
  });
  assert.deepEqual(planBrowserCommand({ type: "abort_bash" }), { kind: "rpc", command: "abort_bash" });
});

test("an extension UI answer becomes omp's control frame", () => {
  assert.deepEqual(planBrowserCommand({ type: "extension_ui_response", id: "u1", value: "yes" }), {
    kind: "control",
    frame: { type: "extension_ui_response", id: "u1", value: "yes" },
  });
  assert.deepEqual(planBrowserCommand({ type: "extension_ui_response", id: "u2", confirmed: true }), {
    kind: "control",
    frame: { type: "extension_ui_response", id: "u2", confirmed: true },
  });
  assert.deepEqual(planBrowserCommand({ type: "extension_ui_response", id: "u3", cancelled: true, timedOut: true }), {
    kind: "control",
    frame: { type: "extension_ui_response", id: "u3", cancelled: true, timedOut: true },
  });
  assert.deepEqual(planBrowserCommand({ type: "extension_ui_response", id: "u4", answers: [{ id: "q1", selectedOptions: ["a"] }] }), {
    kind: "control",
    frame: { type: "extension_ui_response", id: "u4", answers: [{ id: "q1", selectedOptions: ["a"] }] },
  });
  assert.throws(() => planBrowserCommand({ type: "extension_ui_response", id: "u5" }), (error) => error.status === 400);
});

test("an extension UI input becomes a value answer", () => {
  assert.deepEqual(planBrowserCommand({ type: "extension_ui_input", id: "u6", data: "text" }), {
    kind: "control",
    frame: { type: "extension_ui_response", id: "u6", value: "text" },
  });
});

test("unsupported commands are named, not guessed at", () => {
  const plan = planBrowserCommand({ type: "custom_ui_result", id: "x", value: 1 });
  assert.equal(plan.kind, "unsupported");
  assert.equal(plan.reason, OMP_UNSUPPORTED_COMMANDS.custom_ui_result);
});

test("an unknown command is refused the way omp-web refuses one", () => {
  const plan = planBrowserCommand({ type: "teleport" });
  assert.deepEqual(plan, { kind: "unsupported", reason: "no omp counterpart" });
  const error = unsupportedCommandError("teleport");
  assert.equal(error.message, "Unsupported command: teleport");
  assert.equal(error.status, 400);
});