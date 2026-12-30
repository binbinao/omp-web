import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// The skills routes under the omp runtime drive `omp skill list` against a
// throwaway HOME: omp's skill discovery roots (its agent dir, `.agents/skills`,
// Claude plugins, pi's dirs) are all HOME-relative, so a fresh HOME lists only
// the probes written here, never the user's real skills.
const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-web-skills-omp-route-")));
const home = join(root, "home");
const project = join(root, "project");
const agentsSkills = join(home, ".agents", "skills");
mkdirSync(agentsSkills, { recursive: true });
mkdirSync(project, { recursive: true });
mkdirSync(join(agentsSkills, "probe-plain"), { recursive: true });
mkdirSync(join(agentsSkills, "probe-hidden"), { recursive: true });
mkdirSync(join(home, ".omp", "agent", "skills"), { recursive: true });

const previous = {
  runtime: process.env.PI_WEB_AGENT_RUNTIME,
  agentDir: process.env.PI_WEB_OMP_AGENT_DIR,
  configDir: process.env.PI_CONFIG_DIR,
  home: process.env.HOME,
};
process.env.PI_WEB_AGENT_RUNTIME = "omp";
process.env.PI_WEB_OMP_AGENT_DIR = join(home, ".omp", "agent");
process.env.PI_CONFIG_DIR = join(home, ".omp");
process.env.HOME = home;

after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { allowFileRoot } = await jiti.import("@/lib/file-access.ts");
allowFileRoot(project);
const skills = await jiti.import("./route.ts");
const content = await jiti.import("./content/route.ts");
const install = await jiti.import("./install/route.ts");
const { resolveOmpBinary } = await jiti.import("@/lib/omp-rpc/paths.ts");
const ompBinary = resolveOmpBinary(process.env, homedir());
const hasOmp = isAbsolute(ompBinary)
  ? existsSync(ompBinary)
  : (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, ompBinary)));
const skipNoOmp = hasOmp ? false : "omp is not installed";

writeFileSync(join(agentsSkills, "probe-plain", "SKILL.md"), `---
name: probe-plain
description: a plain probe skill
---
# Plain

Body one.
`);
writeFileSync(join(agentsSkills, "probe-hidden", "SKILL.md"), `---
name: probe-hidden
description: a hidden probe skill
hide: true
---
# Hidden

Body two.
`);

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

test("GET lists omp's skills with the hide flag mapped", { skip: skipNoOmp }, async () => {
  const { status, body } = await call(skills.GET, `/api/skills?cwd=${encodeURIComponent(project)}`);
  assert.equal(status, 200);
  assert.equal(body.runtime, "omp");
  assert.equal(body.projectResourcesLoaded, true);
  const plain = body.skills.find((skill) => skill.name === "probe-plain");
  const hidden = body.skills.find((skill) => skill.name === "probe-hidden");
  assert.ok(plain && hidden, "both probes listed");
  assert.equal(plain.disableModelInvocation, false);
  assert.equal(hidden.disableModelInvocation, true);
  assert.equal(plain.sourceInfo.scope, "user");
  assert.equal(plain.sourceInfo.source, "agents");
});

test("PATCH writes the hide flag into the skill's frontmatter", { skip: skipNoOmp }, async () => {
  const filePath = join(agentsSkills, "probe-plain", "SKILL.md");
  const off = await call(skills.PATCH, "/api/skills", "PATCH", {
    cwd: project,
    filePath,
    disableModelInvocation: true,
  });
  assert.equal(off.status, 200);
  assert.equal(off.body.success, true);
  assert.match(readFileSync(filePath, "utf8"), /hide: true/);

  const listed = await call(skills.GET, `/api/skills?cwd=${encodeURIComponent(project)}`);
  assert.equal(listed.body.skills.find((skill) => skill.name === "probe-plain").disableModelInvocation, true);

  const on = await call(skills.PATCH, "/api/skills", "PATCH", {
    cwd: project,
    filePath,
    disableModelInvocation: false,
  });
  assert.equal(on.status, 200);
  assert.doesNotMatch(readFileSync(filePath, "utf8"), /hide:/);
});

test("a bulk PATCH switches every listed file", { skip: skipNoOmp }, async () => {
  const paths = [
    join(agentsSkills, "probe-plain", "SKILL.md"),
    join(agentsSkills, "probe-hidden", "SKILL.md"),
  ];
  const { status, body } = await call(skills.PATCH, "/api/skills", "PATCH", {
    cwd: project,
    filePaths: paths,
    disableModelInvocation: true,
  });
  assert.equal(status, 200);
  assert.equal(body.results.length, 2);
  assert.ok(body.results.every((result) => !result.error));
  assert.match(readFileSync(paths[0], "utf8"), /hide: true/);
  assert.match(readFileSync(paths[1], "utf8"), /hide: true/);

  await call(skills.PATCH, "/api/skills", "PATCH", { cwd: project, filePaths: paths, disableModelInvocation: false });
  assert.doesNotMatch(readFileSync(paths[1], "utf8"), /hide:/);
});

test("a file outside the listing is refused", async () => {
  const stranger = join(root, "not-a-skill.md");
  writeFileSync(stranger, "---\nname: x\n---\n");
  const { status, body } = await call(skills.PATCH, "/api/skills", "PATCH", {
    cwd: project,
    filePath: stranger,
    disableModelInvocation: true,
  });
  assert.equal(status, 404);
  assert.equal(body.error, "Skill not found");
});

test("content serves a listed skill and refuses an unlisted path", { skip: skipNoOmp }, async () => {
  const filePath = join(agentsSkills, "probe-plain", "SKILL.md");
  const ok = await call(content.GET, `/api/skills/content?cwd=${encodeURIComponent(project)}&filePath=${encodeURIComponent(filePath)}`);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.content.includes("Body one."));

  const stranger = join(root, "other.md");
  writeFileSync(stranger, "# Not a skill\n");
  const refused = await call(content.GET, `/api/skills/content?cwd=${encodeURIComponent(project)}&filePath=${encodeURIComponent(stranger)}`);
  assert.equal(refused.status, 404);
});

test("install validates its spec before touching omp", async () => {
  const missing = await call(install.POST, "/api/skills/install", "POST", { package: "", scope: "global", cwd: project });
  assert.equal(missing.status, 400);
});
