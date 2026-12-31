import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createOmpModelsSettings } = await jiti.import("./models.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

import path from "node:path";

test("omp models adapter reports configWrite false and returns resolved models.yml path", async () => {
  const seen = [];
  const data = {
    models: { "acme:one": "Acme One" },
    modelList: [{ id: "one", name: "Acme One", provider: "acme", providerName: "Acme" }],
    defaultModel: { provider: "acme", modelId: "one" },
    defaultThinkingLevel: null,
    savedDefaultThinkingLevel: null,
    thinkingLevels: {},
    thinkingLevelMaps: {},
    thinkingLevelPins: {},
    isScoped: false,
  };
  const agentDir = path.join("/tmp", `omp-agent-${process.pid}`);
  const settings = createOmpModelsSettings({
    agentDir,
    loadModels: async (cwd) => {
      seen.push(cwd);
      return data;
    },
  });
  assert.deepEqual(settings.capabilities, { configWrite: false });
  assert.ok(settings.configWriteRefusal instanceof SettingsRefusal);
  assert.equal(settings.configWriteRefusal.status, 409);
  assert.equal(settings.configWriteRefusal.reason, "omp-runtime");
  assert.deepEqual(await settings.readConfig(), {
    providers: {},
    modelsPath: path.join(agentDir, "models.yml"),
  });
  await assert.rejects(settings.writeConfig({ providers: {} }), (error) =>
    error instanceof SettingsRefusal && error.status === 409 && error.reason === "omp-runtime");
  const cwd = `/tmp/omp-models-adapter-${process.pid}`;
  assert.deepEqual(await settings.listModels({ cwd, scopeAll: false }), data);
  assert.deepEqual(seen, [cwd]);
});
