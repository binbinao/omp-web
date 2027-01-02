import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { checkOmp, ompMissingHint } = await jiti.import("./omp-check.ts");

test("a runnable omp reports its first version line", async () => {
  const r = await checkOmp({ OMP_WEB_OMP_BINARY: "/x/omp" }, async () => "19.2.0\nextra\n");
  assert.deepEqual(r, { ok: true, binary: "/x/omp", version: "19.2.0" });
});

test("a missing binary is reported as missing", async () => {
  const r = await checkOmp({ OMP_WEB_OMP_BINARY: "/x/omp" }, async () => {
    throw Object.assign(new Error("spawn /x/omp ENOENT"), { code: "ENOENT" });
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "missing");
});

test("another failure is reported as failed", async () => {
  const r = await checkOmp({ OMP_WEB_OMP_BINARY: "/x/omp" }, async () => {
    throw new Error("exit 1");
  });
  assert.equal(r.reason, "failed");
});

test("the startup hint names the fix only for a missing binary", () => {
  assert.match(ompMissingHint("spawn omp ENOENT", "omp"), /OMP_WEB_OMP_BINARY/);
  assert.equal(ompMissingHint("boom", "omp"), undefined);
});
