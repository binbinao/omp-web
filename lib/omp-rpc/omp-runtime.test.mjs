import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { AGENT_RUNTIME_ENV, OMP_AGENT_DIR_ENV, OMP_BINARY_ENV, ompRuntimeEnabled, ompRuntimeSettings, resolveAgentRuntimeKind } =
  await jiti.import("./omp-runtime.ts");

test("omp's RPC runtime is the default when PI_WEB_AGENT_RUNTIME is unset or not pi", () => {
  assert.equal(resolveAgentRuntimeKind({}), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "" }), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "   " }), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "0" }), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "omp" }), "omp");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: " OMP " }), "omp");
  assert.equal(ompRuntimeEnabled({}), true);
  assert.equal(ompRuntimeEnabled({ [AGENT_RUNTIME_ENV]: "Omp" }), true);
});

test("PI_WEB_AGENT_RUNTIME=pi selects pi's own runtime, in any case", () => {
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: "pi" }), "pi");
  assert.equal(resolveAgentRuntimeKind({ [AGENT_RUNTIME_ENV]: " PI " }), "pi");
  assert.equal(ompRuntimeEnabled({ [AGENT_RUNTIME_ENV]: "Pi" }), false);
});

test("the omp overrides are read per call, trimmed, and expand leading tilde", () => {
  assert.deepEqual(ompRuntimeSettings({}), {});
  assert.deepEqual(ompRuntimeSettings({ [OMP_BINARY_ENV]: "   ", [OMP_AGENT_DIR_ENV]: "   " }), {});
  assert.deepEqual(ompRuntimeSettings({ [OMP_BINARY_ENV]: " /opt/omp ", [OMP_AGENT_DIR_ENV]: " /tmp/agent " }), {
    binary: "/opt/omp",
    agentDir: "/tmp/agent",
  });
  assert.deepEqual(ompRuntimeSettings({ [OMP_BINARY_ENV]: " ~/bin/omp ", [OMP_AGENT_DIR_ENV]: " ~/omp-agent " }), {
    binary: path.join(os.homedir(), "bin", "omp"),
    agentDir: path.join(os.homedir(), "omp-agent"),
  });
});

test("a settings read sees a change made after the module was imported", () => {
  const env = {};
  assert.deepEqual(ompRuntimeSettings(env), {});
  env[OMP_BINARY_ENV] = "/usr/local/bin/omp";
  assert.deepEqual(ompRuntimeSettings(env), { binary: "/usr/local/bin/omp" });
});
