import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { getSettingsAdapter } = await jiti.import("./index.ts");

test("getSettingsAdapter selects the pi or omp adapter from the runtime environment", async (t) => {
  const previous = process.env.PI_WEB_AGENT_RUNTIME;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = previous;
  });

  delete process.env.PI_WEB_AGENT_RUNTIME;
  const piNotices = await getSettingsAdapter("notices");
  assert.deepEqual(piNotices.capabilities, { write: true });

  process.env.PI_WEB_AGENT_RUNTIME = "omp";
  const ompNotices = await getSettingsAdapter("notices");
  assert.deepEqual(ompNotices.capabilities, { write: false });
  assert.equal((await ompNotices.read()).notices.cacheMisses, false);
});
