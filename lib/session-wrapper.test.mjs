import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { piSession } = await jiti.import("./session-wrapper.ts");

test("piSession returns a pi wrapper and hides the omp runtime", () => {
  const pi = { runtime: "pi", sessionFile: "/tmp/pi.jsonl" };
  assert.equal(piSession(pi), pi);
  assert.equal(piSession({ runtime: "omp", sessionFile: "/tmp/omp.jsonl" }), undefined);
  assert.equal(piSession(undefined), undefined);
});

test("piSession adapts a wrapper built before hot reload added the runtime discriminant", () => {
  const manager = { getEntry: () => undefined };
  const modelRuntime = { getModel: () => undefined };
  const inner = { sessionManager: manager, modelRuntime };
  const legacy = {
    inner,
    sessionFile: "/tmp/legacy.jsonl",
    state: "alive",
    isAlive() { return this.state === "alive"; },
    send(command) { return command.type; },
  };
  const pi = piSession(legacy);
  assert.ok(pi);
  assert.equal(pi.runtime, "pi");
  assert.equal(pi.agentSession, inner);
  assert.equal(pi.liveSessionManager(), manager);
  assert.equal(pi.modelRuntime(), modelRuntime);
  assert.equal(pi.isAlive(), true, "methods stay bound to the wrapped session");
  assert.equal(pi.send({ type: "prompt" }), "prompt");
  assert.equal(piSession(legacy), pi, "a legacy wrapper gets one adapter");
});

test("piSession does not treat a legacy wrapper without inner as pi", () => {
  assert.equal(piSession({ sessionFile: "/tmp/omp.jsonl", isAlive: () => true }), undefined);
});
