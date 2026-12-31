import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { getSettingsAdapter } = await jiti.import("./index.ts");

test("getSettingsAdapter returns omp adapters", async () => {
  const models = await getSettingsAdapter("models");
  assert.deepEqual(models.capabilities, { configWrite: false });
  assert.match((await models.readConfig()).modelsPath, /models\.yml$/);

  const trust = await getSettingsAdapter("trust");
  assert.deepEqual(trust.capabilities, { write: false });
});
