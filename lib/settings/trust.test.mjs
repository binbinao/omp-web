import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createOmpTrustSettings, createPiTrustSettings } = await jiti.import("./trust.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("omp trust adapter is always trusted and refuses writes", async () => {
  const settings = createOmpTrustSettings();
  assert.deepEqual(settings.capabilities, { write: false });
  assert.deepEqual(await settings.read({ cwd: "/definitely/not/allowed" }), {
    requiresTrust: false,
    trusted: true,
    decision: true,
    inherited: false,
    mcpServers: [],
  });
  await assert.rejects(settings.write({ cwd: "/tmp" }), (error) =>
    error instanceof SettingsRefusal && error.status === 409 && error.reason === "trust-not-required");
});

test("pi trust adapter reports write capability", () => {
  assert.deepEqual(createPiTrustSettings().capabilities, { write: true });
});
