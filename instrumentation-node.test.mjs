import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});

const { registerNodeInstrumentation } = await jiti.import("./instrumentation-node.ts");

test("registerNodeInstrumentation registers SIGINT/SIGTERM listeners only once across reloads", (t) => {
  const prevFlag = globalThis.__ompWebStreamShutdownRegistered;
  const beforeSigint = new Set(process.listeners("SIGINT"));
  const beforeSigterm = new Set(process.listeners("SIGTERM"));
  delete globalThis.__ompWebStreamShutdownRegistered;

  t.after(() => {
    globalThis.__ompWebStreamShutdownRegistered = prevFlag;
    for (const listener of process.listeners("SIGINT")) {
      if (!beforeSigint.has(listener)) process.off("SIGINT", listener);
    }
    for (const listener of process.listeners("SIGTERM")) {
      if (!beforeSigterm.has(listener)) process.off("SIGTERM", listener);
    }
  });

  registerNodeInstrumentation();
  const afterFirstSigint = process.listenerCount("SIGINT");
  const afterFirstSigterm = process.listenerCount("SIGTERM");
  assert.equal(afterFirstSigint, beforeSigint.size + 1);
  assert.equal(afterFirstSigterm, beforeSigterm.size + 1);

  registerNodeInstrumentation();
  assert.equal(process.listenerCount("SIGINT"), afterFirstSigint);
  assert.equal(process.listenerCount("SIGTERM"), afterFirstSigterm);
});
