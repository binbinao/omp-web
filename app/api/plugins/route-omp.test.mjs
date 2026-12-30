import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// POST/GET /api/plugins under the omp runtime drive omp's own CLI against a
// throwaway config root and agent dir, never the real ~/.omp.
const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-web-plugins-omp-route-")));
const agentDir = join(root, "agent");
const configDir = join(root, ".ompcfg");
mkdirSync(agentDir, { recursive: true });
mkdirSync(configDir, { recursive: true });
const previous = {
  runtime: process.env.PI_WEB_AGENT_RUNTIME,
  agentDir: process.env.PI_WEB_OMP_AGENT_DIR,
  configDir: process.env.PI_CONFIG_DIR,
};
process.env.PI_WEB_AGENT_RUNTIME = "omp";
process.env.PI_WEB_OMP_AGENT_DIR = agentDir;
process.env.PI_CONFIG_DIR = configDir;

after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { GET, POST } = await jiti.import("./route.ts");
const { resolveOmpBinary } = await jiti.import("@/lib/omp-rpc/paths.ts");
const ompBinary = resolveOmpBinary(process.env, homedir());
const hasOmp = isAbsolute(ompBinary)
  ? existsSync(ompBinary)
  : (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, ompBinary)));
const skipNoOmp = hasOmp ? false : "omp is not installed";

// A minimal plugin omp can install from a local path, offline.
const pluginDir = join(root, "tiny-plugin");
mkdirSync(pluginDir);
writeFileSync(join(pluginDir, "package.json"), JSON.stringify({ name: "tiny-plugin", version: "0.0.1", type: "module" }));

async function post(body) {
  const response = await POST(new Request("http://localhost/api/plugins", {
    method: "POST",
    headers: { host: "localhost", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

async function getList() {
  const response = await GET(new Request("http://localhost/api/plugins?cwd=%2Ftmp"));
  return { status: response.status, body: await response.json() };
}

test("GET lists omp's plugins with the omp runtime flag", async () => {
  const { status, body } = await getList();
  assert.equal(status, 200);
  assert.equal(body.runtime, "omp");
  assert.deepEqual(body.packages, []);
  assert.deepEqual(body.standaloneExtensions, []);
  assert.equal(body.projectResourcesLoaded, true);
});

test("a standalone extension file is listed read-only", async () => {
  const extensionsDir = join(agentDir, "extensions");
  mkdirSync(extensionsDir);
  writeFileSync(join(extensionsDir, "orca-titlebar.ts"), "export default {}");
  const { body } = await getList();
  const extension = body.standaloneExtensions.find((item) => item.name === "orca-titlebar");
  assert.ok(extension, "top-level extension listed");
  assert.equal(extension.enabled, true);
});

test("install, disable, enable and remove run through omp's CLI", { skip: skipNoOmp }, async () => {
  const install = await post({ action: "install", source: pluginDir });
  assert.equal(install.status, 200);
  assert.deepEqual(install.body.packages.map((pkg) => pkg.packageName), ["tiny-plugin"]);
  assert.equal(install.body.packages[0].disabled, false);

  const disable = await post({ action: "disable", source: "tiny-plugin" });
  assert.equal(disable.status, 200);
  assert.equal(disable.body.packages.find((pkg) => pkg.packageName === "tiny-plugin").disabled, true);

  const enable = await post({ action: "enable", source: "tiny-plugin" });
  assert.equal(enable.status, 200);
  assert.equal(enable.body.packages.find((pkg) => pkg.packageName === "tiny-plugin").disabled, false);

  const remove = await post({ action: "remove", source: "tiny-plugin" });
  assert.equal(remove.status, 200);
  assert.deepEqual(remove.body.packages, []);
});

test("a project scope and the extension actions are refused", async () => {
  const project = await post({ action: "enable", source: "x", scope: "project" });
  assert.equal(project.status, 400);

  const extension = await post({ action: "disable-extension", source: "x" });
  assert.equal(extension.status, 400);
});

test("an unknown action is refused", async () => {
  const unknown = await post({ action: "explode", source: "x" });
  assert.equal(unknown.status, 400);
});
