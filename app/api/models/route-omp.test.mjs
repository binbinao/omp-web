import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { PUT: putDefault } = await jiti.import("./default/route.ts");
const { GET: getEnabled, PUT: putEnabled } = await jiti.import("./enabled/route.ts");
const { POST: postRefresh } = await jiti.import("./refresh/route.ts");

function withOmpEnv(t, agentDir) {
  const prevRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_WEB_AGENT_RUNTIME; // omp is default
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    if (prevRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = prevRuntime;
    if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
  });
}

test("PUT /api/models/default refuses with 409 under omp without reading pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-models-default-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const res = await putDefault(
    new Request("http://localhost/api/models/default", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "openai", modelId: "gpt-4o" }),
    }),
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "omp-runtime");
});

test("GET /api/models/enabled returns empty omp-marked view without reading pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-models-enabled-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const res = await getEnabled(new Request("http://localhost/api/models/enabled"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.runtime, "omp");
  assert.equal(body.editable, false);
  assert.deepEqual(body.providers, []);
  assert.equal(body.availableTotal, 0);
});

test("PUT /api/models/enabled refuses with 409 under omp", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-models-enabled-put-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const res = await putEnabled(
    new Request("http://localhost/api/models/enabled", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "clear" }),
    }),
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "omp-runtime");
});

test("POST /api/models/refresh refuses with 409 under omp", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-models-refresh-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const res = await postRefresh(
    new Request("http://localhost/api/models/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "openai" }),
    }),
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "omp-runtime");
});
