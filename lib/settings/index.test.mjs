import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { getSettingsAdapter } = await jiti.import("./index.ts");

test("getSettingsAdapter always returns the omp adapter", async () => {
  const notices = await getSettingsAdapter("notices");
  assert.deepEqual(notices.capabilities, { write: false });
  assert.equal((await notices.read()).notices.cacheMisses, false);

  const trust = await getSettingsAdapter("trust");
  assert.deepEqual(trust.capabilities, { write: false });
});
