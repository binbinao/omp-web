import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-web-skills-check-omp-")));
const project = join(root, "project");
const outside = join(root, "outside");
mkdirSync(project, { recursive: true });
mkdirSync(outside, { recursive: true });

const previousRuntime = process.env.PI_WEB_AGENT_RUNTIME;
process.env.PI_WEB_AGENT_RUNTIME = "omp";

after(() => {
  if (previousRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
  else process.env.PI_WEB_AGENT_RUNTIME = previousRuntime;
  rmSync(root, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { allowFileRoot } = await jiti.import("@/lib/file-access.ts");
allowFileRoot(project);
const { POST } = await jiti.import("./route.ts");

async function call(body) {
  const response = await POST(new Request("http://localhost/api/skills/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

test("POST /api/skills/check routes through the omp skills adapter", async () => {
  const ok = await call({ cwd: project });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { updates: [] });

  const withPackage = await call({ cwd: project, package: "nonexistent", scope: "project" });
  assert.equal(withPackage.status, 200);
  assert.deepEqual(withPackage.body, { updates: [] });

  const missingCwd = await call({ cwd: "" });
  assert.equal(missingCwd.status, 400);

  const deniedCwd = await call({ cwd: outside });
  assert.equal(deniedCwd.status, 403);

  const badPair = await call({ cwd: project, package: "pkg" });
  assert.equal(badPair.status, 400);
});
