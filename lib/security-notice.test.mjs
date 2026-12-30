import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { isNonLoopbackHost } = await jiti.import("./security-notice.ts");

test("loopback hosts are not flagged", () => {
  assert.equal(isNonLoopbackHost("127.0.0.1"), false);
  assert.equal(isNonLoopbackHost("localhost"), false);
  assert.equal(isNonLoopbackHost("::1"), false);
  assert.equal(isNonLoopbackHost("[::1]"), false);
});

test("LAN and public hosts are flagged", () => {
  assert.equal(isNonLoopbackHost("192.168.1.20"), true);
  assert.equal(isNonLoopbackHost("dev.example.com"), true);
});
