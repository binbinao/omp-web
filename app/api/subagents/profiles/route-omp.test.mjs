import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// The subagent profile and settings routes under the omp runtime read and
// write a throwaway agent dir's task agents and config, never ~/.omp.
const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-web-subagents-omp-route-")));
const agentDir = join(root, "agent");
const configDir = join(root, ".ompcfg");
const cwd = join(root, "project");
mkdirSync(join(agentDir, "agents"), { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(cwd, { recursive: true });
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
const { allowFileRoot } = await jiti.import("@/lib/file-access.ts");
allowFileRoot(cwd);
const profiles = await jiti.import("./route.ts");
const settings = await jiti.import("../settings/route.ts");
const { resolveOmpBinary } = await jiti.import("@/lib/omp-rpc/paths.ts");
const ompBinary = resolveOmpBinary(process.env, homedir());
const hasOmp = isAbsolute(ompBinary)
  ? existsSync(ompBinary)
  : (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, ompBinary)));
const skipNoOmp = hasOmp ? false : "omp is not installed";

writeFileSync(join(agentDir, "agents", "reviewer.md"), `---
name: reviewer
description: Reviews code
tools: [read, grep]
---

# Reviewer

Be thorough.
`);

function url(path) {
  return path;
}

async function call(handler, path, method = "GET", body = undefined) {
  const headers = { Host: "localhost" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const request = new Request(`http://localhost${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const response = await handler(request);
  return { status: response.status, body: await response.json() };
}

test("GET lists task agent files from both scopes", async () => {
  const { status, body } = await call(profiles.GET, url(`/api/subagents/profiles?cwd=${encodeURIComponent(cwd)}`));
  assert.equal(status, 200);
  const reviewer = body.profiles.find((profile) => profile.name === "reviewer");
  assert.ok(reviewer, "the user agent listed");
  assert.equal(reviewer.scope, "global");
  assert.equal(reviewer.description, "Reviews code");
  assert.deepEqual(reviewer.tools, ["read", "grep"]);
  assert.ok(reviewer.systemPrompt.includes("# Reviewer"));
});

test("GET refuses a missing cwd", async () => {
  const { status } = await call(profiles.GET, url("/api/subagents/profiles?cwd=%2Fnope"));
  assert.equal(status, 400);
});

test("PUT writes a new task agent file in the project scope", async () => {
  const { status, body } = await call(profiles.PUT, url("/api/subagents/profiles"), "PUT", {
    cwd,
    scope: "project",
    profile: { name: "explorer", displayName: "explorer", description: "Explores", systemPrompt: "# Explorer\n\nLook around.\n", tools: ["glob", "grep"] },
  });
  assert.equal(status, 200);
  assert.equal(body.profile.scope, "project");
  const file = join(cwd, ".omp", "agents", "explorer.md");
  assert.ok(existsSync(file), "file written under <cwd>/.omp/agents");
  const text = readFileSync(file, "utf8");
  assert.match(text, /^---\nname: explorer\n/);
  assert.match(text, /tools: \[glob, grep\]/);
  assert.ok(text.includes("Look around."));
});

test("PATCH toggles membership in task.disabledAgents", { skip: skipNoOmp }, async () => {
  const off = await call(profiles.PATCH, url("/api/subagents/profiles"), "PATCH", {
    cwd,
    scope: "global",
    name: "reviewer",
    enabled: false,
  });
  assert.equal(off.status, 200);
  assert.equal(off.body.profile.enabled, false);

  const { body: listed } = await call(profiles.GET, url(`/api/subagents/profiles?cwd=${encodeURIComponent(cwd)}`));
  assert.equal(listed.profiles.find((profile) => profile.name === "reviewer").enabled, false);

  const on = await call(profiles.PATCH, url("/api/subagents/profiles"), "PATCH", {
    cwd,
    scope: "global",
    name: "reviewer",
    enabled: true,
  });
  assert.equal(on.status, 200);
  assert.equal(on.body.profile.enabled, true);
});

test("DELETE removes the task agent file", async () => {
  const { status } = await call(profiles.DELETE, url("/api/subagents/profiles"), "DELETE", {
    cwd,
    scope: "project",
    name: "explorer",
  });
  assert.equal(status, 200);
  assert.ok(!existsSync(join(cwd, ".omp", "agents", "explorer.md")));
});

test("the settings route reports the omp runtime and refuses writes", async () => {
  const get = await call(settings.GET, url("/api/subagents/settings"));
  assert.equal(get.status, 200);
  assert.deepEqual(get.body, {
    enabled: true,
    maxConcurrent: 10,
    runtime: "omp",
    capabilities: { settingsWrite: false, profilesWrite: true, projectScope: true },
  });

  const put = await call(settings.PUT, url("/api/subagents/settings"), "PUT", { maxConcurrent: 5 });
  assert.equal(put.status, 400);
});
