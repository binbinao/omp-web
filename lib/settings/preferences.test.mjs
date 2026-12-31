import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  createOmpHttpProxySettings,
  createOmpNoticesSettings,
  createOmpQueueModesSettings,
  createOmpToolSettings,
} = await jiti.import("./preferences.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("preference adapters expose omp's inert defaults and 409 refusals", async () => {
  const omp = {
    queueModes: createOmpQueueModesSettings(),
    notices: createOmpNoticesSettings(),
    toolSettings: createOmpToolSettings(),
    httpProxy: createOmpHttpProxySettings(),
  };
  for (const adapter of Object.values(omp)) {
    assert.deepEqual(adapter.capabilities, { write: false });
    assert.ok(adapter.unsupportedWrite instanceof SettingsRefusal);
    assert.equal(adapter.unsupportedWrite.status, 409);
    assert.equal(adapter.unsupportedWrite.reason, "omp-runtime");
  }
  assert.deepEqual(await omp.queueModes.read(), {
    steeringMode: "one-at-a-time",
    followUpMode: "one-at-a-time",
  });
  assert.equal((await omp.notices.read()).notices.cacheMisses, false);
  assert.deepEqual(await omp.toolSettings.read(), {
    isWindows: false,
    powerShellEnabled: false,
    builtinTools: [],
    codemode: "automatic",
    codemodeMode: { value: "on" },
    codemodeInlineBudget: {},
  });
  assert.deepEqual(await omp.httpProxy.read(), {
    enabled: false,
    displayAddress: null,
    sources: { http: "direct", https: "direct" },
  });
  await assert.rejects(omp.queueModes.write({ steeringMode: "all" }), (error) =>
    error instanceof SettingsRefusal && error.status === 409 && error.reason === "omp-runtime");
});
