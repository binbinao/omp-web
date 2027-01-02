import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { createJiti } from "jiti";

// GET and POST /api/mcp run against a temporary omp agent dir and project dir,
// never the real ~/.omp/agent.
const root = realpathSync(await mkdtemp(join(tmpdir(), "omp-web-mcp-omp-route-")));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
const deniedCwd = join(root, "denied");
const previousOmpDir = process.env.OMP_WEB_OMP_AGENT_DIR;
process.env.OMP_WEB_OMP_AGENT_DIR = agentDir;
await mkdir(agentDir, { recursive: true });
await mkdir(join(cwd, ".omp"), { recursive: true });
await mkdir(deniedCwd, { recursive: true });

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { allowFileRoot, getAdditionalAllowedRoots } = await jiti.import("@/lib/allowed-roots.ts");
const { GET, POST } = await jiti.import("./route.ts");

allowFileRoot(cwd);

after(async () => {
  getAdditionalAllowedRoots().delete(cwd);
  if (previousOmpDir === undefined) delete process.env.OMP_WEB_OMP_AGENT_DIR;
  else process.env.OMP_WEB_OMP_AGENT_DIR = previousOmpDir;
  await rm(root, { recursive: true, force: true });
});

const globalPath = join(agentDir, "mcp.json");
const globalAltPath = join(agentDir, ".mcp.json");
const projectPath = join(cwd, ".omp", "mcp.json");
const projectAltPath = join(cwd, ".omp", ".mcp.json");

const globalText = `${JSON.stringify({
  mcpServers: {
    context7: { type: "http", url: "https://mcp.context7.com/mcp" },
    docs: { command: "npx", args: ["docs-mcp"] },
    "disabled-in-entry": { command: "npx", args: ["off-mcp"], enabled: false },
  },
}, null, 2)}\n`;

beforeEach(async () => {
  await writeFile(globalPath, globalText);
  await rm(globalAltPath, { force: true });
  await rm(projectPath, { force: true });
  await rm(projectAltPath, { force: true });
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

test("GET lists global mcp.json without pi-only codemode/toolSearch fields", async () => {
  const res = await get(undefined);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.servers.map((server) => server.name), ["context7", "docs", "disabled-in-entry"]);
  assert.deepEqual(body.files.map((file) => file.path), [globalPath]);
  assert.equal(body.project, undefined);
  assert.equal(body.codemode, undefined);
  assert.equal(body.toolSearchDisabled, undefined);
  assert.deepEqual(body.mcp, { available: true });
});

test("GET refuses a cwd outside allowed roots", async () => {
  const res = await get(deniedCwd);
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.reason, "cwd-denied");
});

test("GET lists global and project .omp/mcp.json plus read-only .mcp.json variants", async () => {
  await writeFile(globalAltPath, JSON.stringify({
    mcpServers: {
      "alt:global": { type: "sse", url: "https://sse.example.com/events" },
    },
  }));
  await writeFile(projectPath, JSON.stringify({
    mcpServers: {
      "my.project server": { command: "node", args: ["server.js"] },
    },
  }));
  await writeFile(projectAltPath, JSON.stringify({
    mcpServers: {
      "alt.project": { type: "sse", url: "https://project.example.com/sse" },
    },
  }));

  const res = await get(cwd);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.project, { cwd });
  assert.deepEqual(
    body.files.map((file) => [file.scope, file.path, Boolean(file.readOnly)]),
    [
      ["global", globalPath, false],
      ["global", globalAltPath, true],
      ["project", projectPath, false],
      ["project", projectAltPath, true],
    ],
  );
  const byName = Object.fromEntries(body.servers.map((server) => [server.name, server]));
  assert.equal(byName["alt:global"].readOnly, true);
  assert.equal(byName["alt:global"].transport, "sse");
  assert.equal(byName["alt:global"].invalidError, undefined);
  assert.equal(byName["my.project server"].scope, "project");
  assert.equal(byName["my.project server"].readOnly, undefined);
  assert.equal(byName["my.project server"].invalidError, undefined);
  assert.equal(byName["alt.project"].readOnly, true);
  assert.equal(byName["alt.project"].transport, "sse");
  assert.equal(byName["alt.project"].invalidError, undefined);
});

test("POST enable and disable write disabledServers/enabledServers in global mcp.json", async () => {
  // Disable an entry that defaults to enabled.
  const disable = await post({ action: "disable", scope: "global", name: "docs" });
  assert.equal(disable.status, 200);
  let doc = JSON.parse(await readFile(globalPath, "utf8"));
  assert.deepEqual(doc.disabledServers, ["docs"]);
  assert.equal(doc.mcpServers.docs.enabled, undefined);

  // Re-enable it: clears disabledServers array.
  const enable = await post({ action: "enable", scope: "global", name: "docs" });
  assert.equal(enable.status, 200);
  doc = JSON.parse(await readFile(globalPath, "utf8"));
  assert.equal(doc.disabledServers, undefined);

  // Enable an entry whose config has enabled: false -> adds to enabledServers.
  const overrideOn = await post({ action: "enable", scope: "global", name: "disabled-in-entry" });
  assert.equal(overrideOn.status, 200);
  doc = JSON.parse(await readFile(globalPath, "utf8"));
  assert.deepEqual(doc.enabledServers, ["disabled-in-entry"]);

  // Verify GET reports effective state.
  const listed = await (await get(undefined)).json();
  const entry = listed.servers.find((server) => server.name === "disabled-in-entry");
  assert.equal(entry.enabled, true);

  // Disable it again -> removes from enabledServers (entry already has enabled: false).
  const overrideOff = await post({ action: "disable", scope: "global", name: "disabled-in-entry" });
  assert.equal(overrideOff.status, 200);
  doc = JSON.parse(await readFile(globalPath, "utf8"));
  assert.equal(doc.enabledServers, undefined);
  assert.equal(doc.disabledServers, undefined);
});

test("project .omp/mcp.json supports add, exposure, and remove without trust blocking", async () => {
  const added = await post({
    action: "add",
    scope: "project",
    cwd,
    name: "team:docs server",
    text: "https://sse.example.com/sse",
    values: {},
    server: 0,
    confirmHostEnv: [],
  });
  assert.equal(added.status, 200);
  let projectDoc = JSON.parse(await readFile(projectPath, "utf8"));
  assert.deepEqual(projectDoc.mcpServers["team:docs server"], { url: "https://sse.example.com/sse" });

  const exposure = await post({
    action: "set-exposure",
    scope: "project",
    cwd,
    name: "team:docs server",
    exposure: "direct",
  });
  assert.equal(exposure.status, 200);
  projectDoc = JSON.parse(await readFile(projectPath, "utf8"));
  assert.equal(projectDoc.mcpServers["team:docs server"].exposure, "direct");

  const removed = await post({
    action: "remove",
    scope: "project",
    cwd,
    name: "team:docs server",
  });
  assert.equal(removed.status, 200);
  projectDoc = JSON.parse(await readFile(projectPath, "utf8"));
  assert.equal(projectDoc.mcpServers["team:docs server"], undefined);
});

test("read-only .mcp.json entries can be toggled via global mcp.json, but refuse remove and set-exposure", async () => {
  await writeFile(projectAltPath, JSON.stringify({
    mcpServers: {
      "ro.server": { type: "sse", url: "https://ro.example.com/sse" },
    },
  }));

  const remove = await post({ action: "remove", scope: "project", cwd, name: "ro.server" });
  assert.equal(remove.status, 409);
  assert.equal(remove.body.reason, "read-only");

  const exposure = await post({ action: "set-exposure", scope: "project", cwd, name: "ro.server", exposure: "direct" });
  assert.equal(exposure.status, 409);
  assert.equal(exposure.body.reason, "read-only");

  const disable = await post({ action: "disable", scope: "project", cwd, name: "ro.server" });
  assert.equal(disable.status, 200);
  const globalDoc = JSON.parse(await readFile(globalPath, "utf8"));
  assert.deepEqual(globalDoc.disabledServers, ["ro.server"]);

  const listed = await (await get(cwd)).json();
  const ro = listed.servers.find((server) => server.name === "ro.server");
  assert.equal(ro.readOnly, true);
  assert.equal(ro.enabled, false);
});

test("a project-scope write without cwd is refused", async () => {
  const { status, body } = await post({ action: "enable", scope: "project", name: "context7" });
  assert.equal(status, 400);
  assert.equal(body.reason, "invalid-request");
});

test("POST add rejects invalid omp server names and accepts SSE JSON", async () => {
  const bad = await post({
    action: "add",
    scope: "global",
    name: "bad!name",
    text: "https://mcp.example.com/mcp",
    values: {},
    server: 0,
    confirmHostEnv: [],
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.reason, "name-invalid");

  const sse = await post({
    action: "add",
    scope: "project",
    cwd,
    name: "events:v1",
    text: JSON.stringify({ mcpServers: { events: { type: "sse", url: "https://events.example.com/sse" } } }),
    values: {},
    server: 0,
    confirmHostEnv: [],
  });
  assert.equal(sse.status, 200);
  const projectDoc = JSON.parse(await readFile(projectPath, "utf8"));
  assert.deepEqual(projectDoc.mcpServers["events:v1"], { type: "sse", url: "https://events.example.com/sse" });
});
