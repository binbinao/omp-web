import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { GET: getProviders } = await jiti.import("./providers/route.ts");
const { POST: postApiKey, DELETE: deleteApiKey } = await jiti.import("./api-key/[provider]/route.ts");
const { GET: getLogin, POST: postLogin } = await jiti.import("./login/[provider]/route.ts");
const { POST: postLogout } = await jiti.import("./logout/[provider]/route.ts");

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

test("GET /api/auth/providers returns empty omp-marked state without reading pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-auth-providers-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const res = await getProviders();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, {
    providers: [],
    oauthProviders: [],
    apiKeyProviders: [],
    providerNames: {},
    runtime: "omp",
  });
});

test("/api/auth/api-key/[provider] refuses POST and DELETE with 409 under omp", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-auth-apikey-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const params = Promise.resolve({ provider: "openai" });
  const postRes = await postApiKey(
    new Request("http://localhost/api/auth/api-key/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: "sk-test" }),
    }),
    { params },
  );
  assert.equal(postRes.status, 409);
  assert.equal((await postRes.json()).reason, "omp-runtime");

  const delRes = await deleteApiKey(
    new Request("http://localhost/api/auth/api-key/openai", { method: "DELETE" }),
    { params },
  );
  assert.equal(delRes.status, 409);
  assert.equal((await delRes.json()).reason, "omp-runtime");
});

test("/api/auth/login/[provider] refuses GET and POST with 409 under omp", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-auth-login-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const params = Promise.resolve({ provider: "openai" });
  const getRes = await getLogin(
    new Request("http://localhost/api/auth/login/openai"),
    { params },
  );
  assert.equal(getRes.status, 409);
  assert.equal((await getRes.json()).reason, "omp-runtime");

  const postRes = await postLogin(
    new Request("http://localhost/api/auth/login/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "openai-123", code: "abc" }),
    }),
    { params },
  );
  assert.equal(postRes.status, 409);
  assert.equal((await postRes.json()).reason, "omp-runtime");
});

test("/api/auth/logout/[provider] refuses POST with 409 under omp", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-auth-logout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpEnv(t, join(root, "nonexistent-pi-agent"));

  const params = Promise.resolve({ provider: "openai" });
  const res = await postLogout(
    new Request("http://localhost/api/auth/logout/openai", { method: "POST" }),
    { params },
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "omp-runtime");
});
