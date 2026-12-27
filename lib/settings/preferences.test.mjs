import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  createOmpHttpProxySettings,
  createOmpNoticesSettings,
  createOmpQueueModesSettings,
  createOmpToolSettings,
  createPiHttpProxySettings,
  createPiNoticesSettings,
  createPiQueueModesSettings,
  createPiToolSettings,
} = await jiti.import("./preferences.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("preference adapters expose the capability matrix and omp's inert defaults", async () => {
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

  for (const adapter of [
    createPiQueueModesSettings(),
    createPiNoticesSettings(),
    createPiToolSettings(),
    createPiHttpProxySettings(),
  ]) {
    assert.deepEqual(adapter.capabilities, { write: true });
    assert.equal(adapter.unsupportedWrite, undefined);
  }
});

test("pi preference adapters validate bodies before touching settings", async () => {
  await assert.rejects(createPiQueueModesSettings().write({}), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.message.includes("Nothing to change"));
  await assert.rejects(createPiQueueModesSettings().write({ steeringMode: "maybe" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
  await assert.rejects(createPiNoticesSettings().write({ key: "unknown", shown: true }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
  await assert.rejects(createPiNoticesSettings().write({ key: "cacheMisses", shown: "yes" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
  await assert.rejects(createPiToolSettings().write([]), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.reason === "invalid-request");
  await assert.rejects(createPiHttpProxySettings().write({ enabled: true }), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.reason === "proxy-required");
});
