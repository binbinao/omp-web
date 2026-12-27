import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { createJiti } from "jiti";

// GET and POST /api/mcp under the omp runtime run against a temporary omp
// agent dir, never the real ~/.omp/agent.
const root = realpathSync(await mkdtemp(join(tmpdir(), "pi-web-mcp-omp-route-")));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
const previousRuntime = process.env.PI_WEB_AGENT_RUNTIME;
const previousOmpDir = process.env.PI_WEB_OMP_AGENT_DIR;
process.env.PI_WEB_AGENT_RUNTIME = "omp";
process.env.PI_WEB_OMP_AGENT_DIR = agentDir;
await mkdir(agentDir, { recursive: true });
await mkdir(cwd, { recursive: true });

after(async () => {
  if (previousRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
  else process.env.PI_WEB_AGENT_RUNTIME = previousRuntime;
  if (previousOmpDir === undefined) delete process.env.PI_WEB_OMP_AGENT_DIR;
  else process.env.PI_WEB_OMP_AGENT_DIR = previousOmpDir;
  await rm(root, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { GET, POST } = await jiti.import("./route.ts");

const globalPath = join(agentDir, "mcp.json");
const globalText = `${JSON.stringify({
  mcpServers: {
    context7: { type: "http", url: "https://mcp.context7.com/mcp" },
    docs: { command: "npx", args: ["docs-mcp"] },
  },
}, null, 2)}\n`;

beforeEach(async () => {
  await writeFile(globalPath, globalText);
});

function get(cwdParam) {
  const url = cwdParam === undefined ? "http://localhost/api/mcp" : `http://localhost/api/mcp?cwd=${encodeURIComponent(cwdParam)}`;
  return GET(new Request(url));
}

async function post(body) {
  const response = await POST(new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { host: "localhost", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

test("GET lists omp's global mcp.json without pi-only parts", async () => {
  const res = await get(undefined);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.servers.map((server) => server.name), ["context7", "docs"]);
  assert.deepEqual(body.files.map((file) => file.scope), ["global"]);
  assert.equal(body.project, undefined);
  assert.equal(body.codemode, undefined);
  assert.equal(body.toolSearchDisabled, undefined);
  assert.deepEqual(body.mcp, { available: true });
});

test("GET ignores a cwd that is no allowed root: omp has no project file", async () => {
  const res = await get(cwd);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.servers.map((server) => server.name), ["context7", "docs"]);
});

test("POST enable and disable write omp's mcp.json", async () => {
  const enable = await post({ action: "enable", scope: "global", name: "context7" });
  assert.equal(enable.status, 200);
  // The writer stores the default by deleting the key, as the SDK editor does.
  const enabled = JSON.parse(await readFile(globalPath, "utf8"));
  assert.equal(enabled.mcpServers.context7.enabled, undefined);

  const disable = await post({ action: "disable", scope: "global", name: "docs" });
  assert.equal(disable.status, 200);
  const disabled = JSON.parse(await readFile(globalPath, "utf8"));
  assert.equal(disabled.mcpServers.docs.enabled, false);
});

test("a project-scope write is refused: omp has no project mcp.json", async () => {
  const { status, body } = await post({ action: "enable", scope: "project", name: "context7" });
  assert.equal(status, 400);
  assert.equal(body.reason, "invalid-request");
});
