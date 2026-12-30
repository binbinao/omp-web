// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OmpTransport, OmpRpcError, ompStartupHint } = await jiti.import("./transport.ts");

const READY = { type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2], maxFrameBytes: 1048576, maxReassembledFrameBytes: 67108864 };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fake omp child: stdio pipes, every inbound frame recorded, kill ends it. */
function fakeOmp() {
  const child = new EventEmitter();
  child.pid = 4242;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = [];
  child.kill = (signal) => { child.killed.push(signal); child.emit("exit", null, signal ?? "SIGTERM"); return true; };
  const sent = [];
  let buffer = "";
  child.stdin.on("data", (chunk) => {
    buffer += chunk.toString();
    const parts = buffer.split("\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (!part.trim()) continue;
      const frame = JSON.parse(part);
      sent.push(frame);
      child.emit("command", frame);
    }
  });
  return { child, sent, write: (frame) => child.stdout.write(JSON.stringify(frame) + "\n") };
}

/** A transport wired to a fake omp. `script` runs per inbound command. */
function boot({ script, ready = true, negotiate = true, chunkedReady = false, readyFrame = READY, transportOptions = {} } = {}) {
  const omp = fakeOmp();
  const spawns = { count: 0 };
  const reply = (frame, data) => omp.write({ type: "response", id: frame.id, command: frame.type, success: true, data });
  const fail = (frame, error, code) => omp.write({ type: "response", id: frame.id, command: frame.type, success: false, error, code });
  const transport = new OmpTransport({
    cwd: "/work",
    ...transportOptions,
    spawnImpl: (command, args, options) => {
      spawns.count += 1;
      omp.child.command = command;
      omp.child.args = args;
      omp.child.spawnOptions = options;
      omp.child.on("command", (frame) => {
        if (negotiate && frame.type === "negotiate_protocol") reply(frame, { protocolVersion: 2 });
        script?.(frame, { reply, fail, omp });
      });
      if (ready) {
        const line = JSON.stringify(readyFrame);
        setImmediate(() => {
          if (chunkedReady) {
            omp.child.stdout.write(line.slice(0, 20));
            setTimeout(() => omp.child.stdout.write(line.slice(20) + "\n"), 5);
          } else omp.child.stdout.write(line + "\n");
        });
      }
      return omp.child;
    },
  });
  return { omp, transport, reply, fail, spawns };
}

const lastId = (omp, type) => omp.sent.find((frame) => frame.type === type).id;

test("start completes the handshake and pins the child environment", async () => {
  const { omp, transport } = boot({ transportOptions: { agentDir: "/agent" } });
  const ready = await transport.start();
  assert.equal(ready.protocolVersion, 1);
  assert.equal(transport.protocolVersion, 2);
  assert.equal(transport.maxFrameBytes, 1048576);
  assert.equal(transport.maxReassembledFrameBytes, 67108864);
  assert.deepEqual(omp.child.args, ["--mode", "rpc", "--cwd", "/work"]);
  assert.equal(omp.child.spawnOptions.cwd, "/work");
  assert.equal(omp.child.spawnOptions.env.PI_CODING_AGENT_DIR, "/agent");
  assert.equal(omp.child.spawnOptions.env.PI_NO_TITLE, "1");
  assert.equal(omp.child.spawnOptions.env.PI_NOTIFICATIONS, "off");
  assert.deepEqual(omp.sent.map((frame) => frame.type), ["negotiate_protocol"]);
  assert.equal(omp.sent[0].protocolVersion, 2);
  assert.equal(transport.pid, 4242);
  await transport.close(10);
});

test("a ready frame split across chunks still starts", async () => {
  const { transport } = boot({ chunkedReady: true });
  const ready = await transport.start();
  assert.equal(ready.type, "ready");
  await transport.close(10);
});

test("a v1-only server skips negotiation", async () => {
  const { omp, transport } = boot({ readyFrame: { ...READY, supportedProtocolVersions: [1] } });
  await transport.start();
  assert.equal(transport.protocolVersion, 1);
  assert.deepEqual(omp.sent, []);
  await transport.close(10);
});

test("extra CLI arguments come after --mode rpc and --cwd", async () => {
  const { omp, transport } = boot({ transportOptions: { args: ["--model", "gemini/g25"] } });
  await transport.start();
  assert.deepEqual(omp.child.args, ["--mode", "rpc", "--cwd", "/work", "--model", "gemini/g25"]);
  await transport.close(10);
});

test("start is idempotent and spawns once", async () => {
  const { transport, spawns } = boot();
  const [first, second] = await Promise.all([transport.start(), transport.start()]);
  assert.equal(spawns.count, 1);
  assert.equal(first, second);
  await transport.close(10);
});

test("responses settle by id, not by arrival order", async () => {
  let stateFrame;
  const { omp, transport } = boot({ script: (frame, { reply }) => {
    if (frame.type === "get_tree") {
      reply(frame, { tree: [{ id: "r1" }], leafId: "r1" });
      setTimeout(() => reply(stateFrame, { sessionId: "s1" }), 5);
    }
    if (frame.type === "get_state") stateFrame = frame;
  } });
  await transport.start();
  const [tree, state] = await Promise.all([transport.send("get_tree"), transport.send("get_state")]);
  assert.deepEqual(tree, { tree: [{ id: "r1" }], leafId: "r1" });
  assert.deepEqual(state, { sessionId: "s1" });
  assert.notEqual(lastId(omp, "get_tree"), lastId(omp, "get_state"));
  await transport.close(10);
});

test("a failed response rejects with the command and omp code", async () => {
  const { transport } = boot({ script: (frame, { fail }) => {
    if (frame.type === "set_model") fail(frame, "Model not found: a/b", "unknown_model");
  } });
  await transport.start();
  await assert.rejects(
    transport.send("set_model", { provider: "a", modelId: "b" }),
    (error) => error instanceof OmpRpcError
      && error.kind === "response"
      && error.command === "set_model"
      && error.code === "unknown_model"
      && /Model not found/.test(error.message),
  );
  await transport.close(10);
});

const ERROR_KIND = (kind) => (error) => error instanceof OmpRpcError && error.kind === kind;

test("a response with an unknown id is surfaced, not matched", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const seen = [];
  transport.on("unmatched_response", (frame) => seen.push(frame));
  omp.write({ type: "response", id: "w999", command: "get_state", success: true, data: {} });
  await delay(10);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, "w999");
  await transport.close(10);
});

test("a prompt resolves on its response and completes on prompt_result", async () => {
  const results = [];
  const { omp, transport } = boot({ script: (frame, { reply, omp: fake }) => {
    if (frame.type !== "prompt") return;
    reply(frame, { agentInvoked: true });
    setTimeout(() => fake.write({ type: "prompt_result", id: frame.id, agentInvoked: true, status: "completed", sessionSettled: true }), 10);
  } });
  await transport.start();
  transport.on("prompt_result", (frame) => results.push(frame));
  const ack = transport.send("prompt", { message: "hi" }, { id: "p1" });
  const waiting = transport.awaitPromptResult("p1");
  assert.equal((await ack).agentInvoked, true);
  const result = await waiting;
  assert.equal(result.status, "completed");
  assert.equal(results.length, 1);
  assert.equal((await transport.awaitPromptResult("p1")).sessionSettled, true);
  assert.equal(lastId(omp, "prompt"), "p1");
  await transport.close(10);
});

test("prompt completion can time out", async () => {
  const { transport } = boot();
  await transport.start();
  await assert.rejects(transport.awaitPromptResult("gone", 20), ERROR_KIND("timeout"));
  await transport.close(10);
});

test("a command that is never answered times out", async () => {
  const { transport } = boot();
  await transport.start();
  await assert.rejects(transport.send("get_state", undefined, { timeoutMs: 20 }), (error) => ERROR_KIND("timeout")(error) && error.command === "get_state");
  await transport.close(10);
});

test("an exit before ready rejects start with the stderr tail", async () => {
  const { omp, transport } = boot({ ready: false });
  const starting = transport.start();
  setImmediate(() => {
    omp.child.stderr.write("No models available. Configure one with `omp models`.\n");
    omp.child.emit("exit", 1, null);
  });
  await assert.rejects(starting, (error) => error.kind === "startup" && /code 1/.test(error.message) && /No models available/.test(error.detail));
  assert.equal(ompStartupHint(transport.stderrText()), "No models available. Configure one with `omp models`.");
  await transport.close(10);
});

test("a non-JSON line fails the handshake", async () => {
  const { omp, transport } = boot({ ready: false });
  const starting = transport.start();
  setImmediate(() => omp.child.stdout.write("not json\n"));
  await assert.rejects(starting, (error) => error.kind === "protocol" && /Failed to parse/.test(error.message));
  await transport.close(10);
});

test("a non-JSON line after ready fails in-flight requests/waiters and closes the child", async () => {
  const { omp, transport } = boot();
  await transport.start();
  const errors = [];
  transport.on("protocol_error", (error) => errors.push(error));
  const pending = transport.send("get_state");
  const waiter = transport.awaitPromptResult("p1");
  omp.child.stdout.write("garbage\n");
  await assert.rejects(pending, ERROR_KIND("protocol"));
  await assert.rejects(waiter, ERROR_KIND("protocol"));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].kind, "protocol");
  assert.equal(transport.running, false);
  await transport.close(10);
});

test("server-pushed frames are delivered under their own type", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const seen = [];
  transport.on("session_info_update", (frame) => seen.push(["session_info_update", frame]));
  transport.on("agent_event", (frame) => seen.push(["agent_event", frame]));
  omp.write({ type: "session_info_update", title: "hello" });
  omp.write({ type: "agent_event", event: { type: "turn_start" } });
  await delay(10);
  assert.deepEqual(seen.map(([type]) => type), ["session_info_update", "agent_event"]);
  assert.equal(seen[0][1].title, "hello");
  await transport.close(10);
});

test("close rejects everything pending and ends the child", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const pending = transport.send("get_state");
  pending.catch(() => undefined);
  await transport.close(10);
  await assert.rejects(pending, (error) => ERROR_KIND("exit")(error) && /closed/.test(error.message));
  assert.deepEqual(omp.child.killed, ["SIGTERM"]);
  assert.equal(transport.running, false);
  await transport.close(10);
});

test("close resolves immediately when the child has already exited", async () => {
  const { omp, transport } = boot();
  await transport.start();
  omp.child.emit("exit", 0, null);
  const start = Date.now();
  await transport.close(5_000);
  assert.ok(Date.now() - start < 200, "close should not wait for graceMs after exit");
  assert.deepEqual(omp.child.killed, []);
});

test("control frames go out as their own lines", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  transport.writeControl({ type: "host_tool_result", id: "h1", result: { content: [{ type: "text", text: "ok" }] } });
  transport.writeControl({ type: "extension_ui_response", id: "u1", confirmed: true });
  await delay(10);
  const control = omp.sent.filter((frame) => frame.type.startsWith("host_") || frame.type === "extension_ui_response");
  assert.deepEqual(control.map((frame) => frame.type), ["host_tool_result", "extension_ui_response"]);
  assert.equal(control[0].result.content[0].text, "ok");
  assert.equal(control[1].confirmed, true);
  await transport.close(10);
});

test("sending to a closed transport fails instead of writing", async () => {
  const { transport } = boot();
  await transport.start();
  await transport.close(10);
  await assert.rejects(transport.send("get_state"), ERROR_KIND("exit"));
});

test("send and writeControl reject during close without writing to stdin", async () => {
  const { omp, transport } = boot();
  await transport.start();
  const closing = transport.close(50);
  await assert.rejects(transport.send("get_state"), ERROR_KIND("exit"));
  assert.throws(
    () => transport.writeControl({ type: "extension_ui_response", id: "u1", confirmed: true }),
    ERROR_KIND("exit"),
  );
  await closing;
  assert.equal(omp.sent.some((frame) => frame.type === "get_state" || frame.type === "extension_ui_response"), false);
});

test("stdin EPIPE errors are caught without crashing", async () => {
  const { omp, transport } = boot();
  await transport.start();
  const stdinErrors = [];
  transport.on("stdin_error", (error) => stdinErrors.push(error));
  const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
  omp.child.stdin.emit("error", epipe);
  assert.equal(stdinErrors.length, 1);
  assert.equal(stdinErrors[0], epipe);
  await transport.close(10);
});
test("a single-field envelope is unwrapped like omp's own client", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const pending = transport.send("get_available_models");
  await delay(5);
  reply(omp.sent.at(-1), { models: [{ id: "mock-1", provider: "mock" }] });
  assert.deepEqual(await pending, [{ id: "mock-1", provider: "mock" }]);
  await transport.close(10);
});

test("sendRaw and unwrap: false keep the envelope", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const raw = transport.sendRaw("get_messages");
  await delay(5);
  reply(omp.sent.at(-1), { messages: [{ role: "user" }] });
  assert.deepEqual(await raw, { messages: [{ role: "user" }] });
  const kept = transport.send("get_messages", undefined, { unwrap: false });
  await delay(5);
  reply(omp.sent.at(-1), { messages: [{ role: "user" }] });
  assert.deepEqual(await kept, { messages: [{ role: "user" }] });
  await transport.close(10);
});

test("a nullable command may answer null", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const pending = transport.send("cycle_model");
  await delay(5);
  reply(omp.sent.at(-1), null);
  assert.equal(await pending, null);
  await transport.close(10);
});

test("an envelope without the expected field is returned unchanged", async () => {
  const { omp, reply, transport } = boot();
  await transport.start();
  const pending = transport.send("get_available_commands");
  await delay(5);
  reply(omp.sent.at(-1), { unexpected: true });
  assert.deepEqual(await pending, { unexpected: true });
  await transport.close(10);
});
