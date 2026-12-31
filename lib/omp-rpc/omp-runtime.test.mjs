import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OMP_AGENT_DIR_ENV, OMP_BINARY_ENV, ompRuntimeSettings } =
  await jiti.import("./omp-runtime.ts");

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
