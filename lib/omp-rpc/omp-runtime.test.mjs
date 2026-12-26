import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { AGENT_RUNTIME_ENV, OMP_AGENT_DIR_ENV, OMP_BINARY_ENV, ompRuntimeEnabled, ompRuntimeSettings, resolveAgentRuntimeKind } =
  await jiti.import("./omp-runtime.ts");

test("pi's own runtime is the default", () => {
  assert.equal(resolveAgentRuntimeKind({}), "pi");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "" }), "pi");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "pi" }), "pi");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "0" }), "pi");
  assert.equal(ompRuntimeEnabled({}), false);
});

test("PI_WEB_AGENT_RUNTIME=omp selects the omp runtime, in any case", () => {
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "omp" }), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: " OMP " }), "omp");
  assert.equal(ompRuntimeEnabled({ [AGENT_RUNTIME_ENV]: "Omp" }), true);
});

test("the omp overrides are read per call and trimmed", () => {
  assert.deepEqual(ompRuntimeSettings({}), {});
  assert.deepEqual(ompRuntimeSettings({ [OMP_BINARY_ENV]: "   " }), {});
  assert.deepEqual(ompRuntimeSettings({ [OMP_BINARY_ENV]: " /opt/omp ", [OMP_AGENT_DIR_ENV]: " /tmp/agent " }), {
    binary: "/opt/omp",
    agentDir: "/tmp/agent",
  });
});

test("a settings read sees a change made after the module was imported", () => {
  const env = {};
  assert.deepEqual(ompRuntimeSettings(env), {});
  env[OMP_BINARY_ENV] = "/usr/local/bin/omp";
  assert.deepEqual(ompRuntimeSettings(env), { binary: "/usr/local/bin/omp" });
});
