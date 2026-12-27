import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
process.env.PI_WEB_AGENT_RUNTIME = "omp";

const home = mkdtempSync(join(tmpdir(), "pi-backed-omp-"));
const agentDir = join(home, ".omp", "agent");
process.env.HOME = home;
process.env.PI_WEB_OMP_AGENT_DIR = agentDir;
process.env.PI_CODING_AGENT_DIR = agentDir;

const queueModes = await jiti.import("./queue-modes/route.ts");
const notices = await jiti.import("./notices/route.ts");
const tools = await jiti.import("./tools/settings/route.ts");
const modelsConfig = await jiti.import("./models-config/route.ts");
const httpProxy = await jiti.import("./http-proxy/route.ts");

function post(route, body) {
  return new Request("http://localhost" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", Host: "localhost" },
    body: JSON.stringify(body),
  });
}

function put(route, body) {
  return new Request("http://localhost" + route, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Host: "localhost" },
    body: JSON.stringify(body),
  });
}

// A pi settings file the routes would write if they did not refuse: the proof
// they stop before touching it.
const piSettings = join(home, ".pi", "agent", "settings.json");
mkdirSync(join(home, ".pi", "agent"), { recursive: true });
writeFileSync(piSettings, JSON.stringify({ steeringMode: "one-at-a-time" }));

test("queue-modes: GET carries the omp capability, PUT refuses and leaves pi's file alone", async () => {
  const get = await queueModes.GET();
  const body = await get.json();
  assert.equal(body.runtime, undefined);
  assert.deepEqual(body.capabilities, { write: false });
  assert.equal(body.steeringMode, "one-at-a-time");

  const write = await queueModes.PUT(put("/api/queue-modes", { steeringMode: "all" }));
  assert.equal(write.status, 409);
  assert.equal((await write.json()).reason, "omp-runtime");
  assert.equal(JSON.parse(await (await import("node:fs/promises")).readFile(piSettings, "utf8")).steeringMode, "one-at-a-time");
});

test("notices: GET carries the capability, PUT refuses", async () => {
  const get = await notices.GET();
  assert.deepEqual((await get.json()).capabilities, { write: false });
  const write = await notices.PUT(post("/api/notices", { key: "cacheMisses", shown: true }));
  assert.equal(write.status, 409);
});

test("tools settings: GET carries the capability, PUT refuses", async () => {
  const get = await tools.GET();
  assert.deepEqual((await get.json()).capabilities, { write: false });
  const write = await tools.PUT(put("/api/tools/settings", { builtinTools: ["read"] }));
  assert.equal(write.status, 409);
});

test("models-config: GET carries the capability, PUT refuses", async () => {
  const get = await modelsConfig.GET();
  const body = await get.json();
  assert.equal(body.runtime, undefined);
  assert.deepEqual(body.capabilities, { configWrite: false });
  assert.deepEqual(body.providers, {});
  const write = await modelsConfig.PUT(put("/api/models-config", { providers: {} }));
  assert.equal(write.status, 409);
});

test("http-proxy: GET carries the capability, PUT refuses", async () => {
  const get = await httpProxy.GET();
  const body = await get.json();
  assert.equal(body.runtime, undefined);
  assert.deepEqual(body.capabilities, { write: false });
  const write = await httpProxy.PUT(put("/api/http-proxy", { enabled: true, httpProxy: "http://127.0.0.1:9" }));
  assert.equal(write.status, 409);
});

test.after(() => rmSync(home, { recursive: true, force: true }));
