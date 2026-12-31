import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true, moduleCache: false });
const {
  resolveSessionIdleTimeoutMs,
  resolveSessionShutdownDeadlineMs,
} = await jiti.import("./session-runtime-constants.ts");

test("defaults to the 10-minute idle timeout when the env var is unset or blank", () => {
  assert.equal(resolveSessionIdleTimeoutMs(), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs(""), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("   "), 10 * 60 * 1000);
});

test("treats zero as disabling idle shutdown", () => {
  assert.equal(resolveSessionIdleTimeoutMs("0"), 0);
});

test("uses a positive idle timeout value in milliseconds", () => {
  assert.equal(resolveSessionIdleTimeoutMs("1800000"), 1_800_000);
  assert.equal(resolveSessionIdleTimeoutMs("2147483647"), 2_147_483_647);
});

test("falls back to the 10-minute default and warns for invalid or out-of-range idle timeout values", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(resolveSessionIdleTimeoutMs("abc"), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("-5"), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("NaN"), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("Infinity"), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("2147483648"), 10 * 60 * 1000);
  assert.equal(resolveSessionIdleTimeoutMs("2592000000"), 10 * 60 * 1000);
  assert.equal(warn.mock.callCount(), 6);
});

test("defaults the shutdown deadline to 5 seconds when the env var is unset or blank", () => {
  assert.equal(resolveSessionShutdownDeadlineMs(), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs(""), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("   "), 5_000);
});

test("uses a positive shutdown deadline in milliseconds", () => {
  assert.equal(resolveSessionShutdownDeadlineMs("250"), 250);
  assert.equal(resolveSessionShutdownDeadlineMs("2147483647"), 2_147_483_647);
});

test("falls back to the 5-second deadline and warns for zero, invalid or out-of-range values", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(resolveSessionShutdownDeadlineMs("0"), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("abc"), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("-5"), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("NaN"), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("Infinity"), 5_000);
  assert.equal(resolveSessionShutdownDeadlineMs("2147483648"), 5_000);
  assert.equal(warn.mock.callCount(), 6);
});
