import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { loadPiSdkInternals } = await jiti.import("./pi-sdk-internals.ts");
const { createMcpSignInDeps, signOutMcpServer } = await jiti.import("./mcp-sign-in.ts");
const { guardedCredentialStore } = await jiti.import("./mcp-sign-out.ts");
const { openTestConnection } = await jiti.import("./mcp-test.ts");
const { invalidateModelRuntimeWithExtensions } = await jiti.import("./model-runtime.ts");

function withOmpAndPiDirs(t, ompDir, piDir) {
  const prevRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  const prevOmpDir = process.env.PI_WEB_OMP_AGENT_DIR;
  const prevPiDir = process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_WEB_AGENT_RUNTIME;
  process.env.PI_WEB_OMP_AGENT_DIR = ompDir;
  process.env.PI_CODING_AGENT_DIR = piDir;
  t.after(() => {
    if (prevRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = prevRuntime;
    if (prevOmpDir === undefined) delete process.env.PI_WEB_OMP_AGENT_DIR;
    else process.env.PI_WEB_OMP_AGENT_DIR = prevOmpDir;
    if (prevPiDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevPiDir;
    invalidateModelRuntimeWithExtensions();
  });
}

test("MCP OAuth store and signOutMcpServer use omp agent dir instead of pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-mcp-auth-"));
  const ompDir = join(root, "omp-agent");
  const piDir = join(root, "pi-agent");
  await mkdir(ompDir, { recursive: true });
  await mkdir(piDir, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpAndPiDirs(t, ompDir, piDir);

  const internals = await loadPiSdkInternals();
  assert.equal(internals.ok, true);

  const deps = createMcpSignInDeps(internals);
  deps.store("demo", "https://mcp.example.com/sse").save({
    tokens: { accessToken: "omp-tok", tokenType: "Bearer" },
  });

  assert.equal(existsSync(join(piDir, "mcp-auth.json")), false, "pi mcp-auth.json must not be created");
  assert.equal(existsSync(join(ompDir, "mcp-auth.json")), true, "omp mcp-auth.json must be created");

  const ompAuth = JSON.parse(await readFile(join(ompDir, "mcp-auth.json"), "utf8"));
  assert.equal(ompAuth["mcp__demo|https://mcp.example.com/sse"]?.tokens?.accessToken, "omp-tok");

  const removed = signOutMcpServer("demo", "https://mcp.example.com/sse", ompDir, internals);
  assert.equal(removed, true);
  const afterSignOut = JSON.parse(await readFile(join(ompDir, "mcp-auth.json"), "utf8"));
  assert.equal(afterSignOut["mcp__demo|https://mcp.example.com/sse"], undefined);
});

test("guardedCredentialStore uses omp agent dir instead of pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-mcp-guarded-"));
  const ompDir = join(root, "omp-agent");
  const piDir = join(root, "pi-agent");
  await mkdir(ompDir, { recursive: true });
  await mkdir(piDir, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpAndPiDirs(t, ompDir, piDir);

  const internals = await loadPiSdkInternals();
  assert.equal(internals.ok, true);

  const store = guardedCredentialStore(internals, () => {});
  store.forServer("demo", "https://mcp.example.com/sse").save({
    tokens: { accessToken: "guarded-tok", tokenType: "Bearer" },
  });

  assert.equal(existsSync(join(piDir, "mcp-auth.json")), false, "pi mcp-auth.json must not be created");
  assert.equal(existsSync(join(ompDir, "mcp-auth.json")), true, "omp mcp-auth.json must be created");
});

test("openTestConnection uses omp mcp-auth.json and skips pi ModelRuntime for providerToken", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-mcp-test-"));
  const ompDir = join(root, "omp-agent");
  const piDir = join(root, "pi-agent");
  await mkdir(ompDir, { recursive: true });
  await mkdir(piDir, { recursive: true });
  await writeFile(join(piDir, "auth.json"), JSON.stringify({
    openai: { type: "api_key", key: "sk-pi-secret" },
  }));
  t.after(() => rm(root, { recursive: true, force: true }));
  withOmpAndPiDirs(t, ompDir, piDir);

  const internals = await loadPiSdkInternals();
  assert.equal(internals.ok, true);

  let capturedOptions;
  class SpyMcpServerConnection {
    constructor(options) {
      capturedOptions = options;
    }
  }

  openTestConnection(
    {
      scope: "global",
      name: "demo",
      sourcePath: join(ompDir, "mcp.json"),
      configKey: "key",
      config: { url: "https://mcp.example.com/sse", auth: { type: "bearer", provider: "openai" } },
      cwd: root,
    },
    { ...internals, McpServerConnection: SpyMcpServerConnection },
  );

  const token = await capturedOptions.providerToken("openai");
  assert.equal(token, undefined, "providerToken must not read pi auth.json under omp");

  capturedOptions.credentials.forServer("demo", "https://mcp.example.com/sse").save({
    tokens: { accessToken: "conn-tok", tokenType: "Bearer" },
  });
  assert.equal(existsSync(join(piDir, "mcp-auth.json")), false, "pi mcp-auth.json must not be created");
  assert.equal(existsSync(join(ompDir, "mcp-auth.json")), true, "omp mcp-auth.json must be created");
});
