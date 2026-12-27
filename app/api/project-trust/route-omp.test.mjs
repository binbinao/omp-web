import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { GET, POST } = await jiti.import("./route.ts");

const home = mkdtempSync(join(tmpdir(), "omp-trust-"));
process.env.PI_WEB_AGENT_RUNTIME = "omp";
process.env.HOME = home;
// pi's trust store, deliberately recording an untrusted decision for /tmp:
// the omp branch must never read it.
mkdirSync(join(home, ".pi"), { recursive: true });
writeFileSync(
  join(home, ".pi", "trust.json"),
  JSON.stringify({ "trustedDirectories": {}, "untrustedDirectories": { "/tmp": "test" } }),
);

function call(handler, path, method = "GET", body = undefined) {
  const headers = { Host: "localhost" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const request = new Request(`http://localhost${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return handler(request);
}

test("GET reports always-trusted under the omp runtime", async () => {
  const response = await call(GET, "/api/project-trust?cwd=%2Ftmp");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.requiresTrust, false);
  assert.equal(body.trusted, true);
  assert.equal(body.decision, true);
  assert.equal(body.runtime, undefined);
  assert.deepEqual(body.capabilities, { write: false });
  assert.deepEqual(body.mcpServers, []);
});

test("GET ignores pi's trust store under the omp runtime", async () => {
  // /tmp has an untrusted decision in the pi store written above; under omp
  // that store is never consulted, so the status stays trusted.
  const response = await call(GET, "/api/project-trust?cwd=%2Ftmp");
  const body = await response.json();
  assert.equal(body.trusted, true);
  assert.equal(body.decisionError, undefined);
});

test("GET answers even a cwd outside the allowed roots", async () => {
  const response = await call(GET, "/api/project-trust?cwd=%2Fetc");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.trusted, true);
});

test("POST refuses: there is nothing to trust under omp", async () => {
  const response = await call(POST, "/api/project-trust", "POST", { cwd: "/tmp" });
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.reason, "trust-not-required");
});
