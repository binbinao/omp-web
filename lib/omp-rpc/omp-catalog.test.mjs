import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { ompModelThinkingLevels, ompModelsData, probeOmpCatalog } = await jiti.import("./omp-catalog.ts");

/** One model as omp's `get_available_models` lists it. */
function model(overrides = {}) {
  return {
    id: "mock-1",
    provider: "mock",
    name: "Mock One",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...overrides,
  };
}

/** The state omp reports for a fresh child: the model it would run. */
function state(overrides = {}) {
  return {
    sessionId: "s1",
    isStreaming: false,
    isCompacting: false,
    thinkingLevel: "high",
    model: model(),
    ...overrides,
  };
}

/** A transport that answers the two reads the probe makes, with the calls kept for assertions. */
function fakeTransport({ models = [model()], reportedState = state() } = {}) {
  const calls = [];
  return {
    calls,
    start: async () => { calls.push("start"); },
    send: async (command) => {
      calls.push(command);
      if (command === "get_available_models") return models;
      if (command === "get_state") return reportedState;
      return undefined;
    },
    close: async () => { calls.push("close"); },
  };
}

test("projects omp's catalog onto omp-web's model list", () => {
  const data = ompModelsData({
    models: [
      model({ thinking: { mode: "effort", efforts: ["low", "high"] } }),
      model({ id: "mock-2", provider: "other", name: "Mock Two", input: ["text", "image"] }),
    ],
    state: state(),
  });
  assert.deepEqual(data.modelList, [
    { id: "mock-1", name: "Mock One", provider: "mock", providerName: "mock", input: ["text"] },
    { id: "mock-2", name: "Mock Two", provider: "other", providerName: "other", input: ["text", "image"] },
  ]);
  assert.deepEqual(data.models, { "mock:mock-1": "Mock One", "other:mock-2": "Mock Two" });
  assert.deepEqual(data.defaultModel, { provider: "mock", modelId: "mock-1" });
  assert.equal(data.defaultThinkingLevel, "high");
  assert.deepEqual(data.thinkingLevels, { "mock:mock-1": ["off", "low", "high"], "other:mock-2": ["off"] });
  assert.deepEqual(data.thinkingLevelMaps, {});
  assert.deepEqual(data.thinkingLevelPins, {});
  assert.equal(data.savedDefaultThinkingLevel, null);
  assert.equal(data.isScoped, false);
});

test("a level omp has not chosen yet is no level at all", () => {
  const data = ompModelsData({ models: [model()], state: state({ thinkingLevel: "inherit" }) });
  assert.equal(data.defaultThinkingLevel, null);
  const absent = ompModelsData({ models: [model()] });
  assert.equal(absent.defaultThinkingLevel, null);
  assert.deepEqual(absent.defaultModel, { provider: "mock", modelId: "mock-1" });
});

test("an empty catalog answers omp-web's empty shape", () => {
  const data = ompModelsData({ models: [] });
  assert.deepEqual(data.modelList, []);
  assert.equal(data.defaultModel, null);
  assert.deepEqual(data.thinkingLevels, {});
});

test("a model without efforts still offers off", () => {
  assert.deepEqual(ompModelThinkingLevels(model()), ["off"]);
  assert.deepEqual(
    ompModelThinkingLevels(model({ thinking: { mode: "effort", efforts: ["minimal", "xhigh"] } })),
    ["off", "minimal", "xhigh"],
  );
});

test("the probe reads both commands and ends the child", async () => {
  const transport = fakeTransport();
  const catalog = await probeOmpCatalog({ cwd: "/tmp/mock", transport });
  assert.deepEqual(transport.calls, ["start", "get_available_models", "get_state", "close"]);
  assert.deepEqual(catalog.models, [model()]);
  assert.equal(catalog.state.thinkingLevel, "high");
});

test("a failed read still ends the child", async () => {
  const transport = fakeTransport();
  transport.send = async (command) => {
    transport.calls.push(command);
    if (command === "get_available_models") throw new Error("Model list is unavailable");
    return undefined;
  };
  await assert.rejects(
    probeOmpCatalog({ cwd: "/tmp/mock", transport }),
    /Model list is unavailable/,
  );
  assert.deepEqual(transport.calls, ["start", "get_available_models", "close"]);
});

test("a failed start still ends the child", async () => {
  const transport = fakeTransport();
  transport.start = async () => {
    transport.calls.push("start");
    throw new Error("omp sent no ready frame within 50 ms");
  };
  await assert.rejects(
    probeOmpCatalog({ cwd: "/tmp/mock", transport }),
    /omp sent no ready frame/,
  );
  assert.deepEqual(transport.calls, ["start", "close"]);
});

test("a catalog that is not a list is read as no models", async () => {
  const transport = fakeTransport({ models: null });
  const catalog = await probeOmpCatalog({ cwd: "/tmp/mock", transport });
  assert.deepEqual(catalog.models, []);
});