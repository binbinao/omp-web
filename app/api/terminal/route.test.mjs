import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(path.join(os.tmpdir(), "omp-web-terminal-route-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");

test.after(() => rm(agentDir, { recursive: true, force: true }));

test("a deleted folder is refused with the typed cwd-missing body, not a 500 naming the OS error", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "omp-web-terminal-route-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const gone = path.join(parent, "deleted-project");

  const response = await POST(new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cwd: gone }),
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: `Directory does not exist: ${gone}`,
    reason: "cwd-missing",
    cwd: gone,
  });
});

test("reusing a terminal id across workspaces returns 409 instead of 500", async (t) => {
  const { allowFileRoot } = await jiti.import("../../../lib/file-access.ts");
  const { killTerminal } = await jiti.import("../../../lib/terminal-manager.ts");
  const dirA = await mkdtemp(path.join(os.tmpdir(), "omp-web-terminal-a-"));
  const dirB = await mkdtemp(path.join(os.tmpdir(), "omp-web-terminal-b-"));
  const id = "0123456789abcdef0123456789abcdef";
  t.after(async () => {
    killTerminal(id);
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  });
  allowFileRoot(dirA);
  allowFileRoot(dirB);

  const first = await POST(new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, cwd: dirA }),
  }));
  assert.equal(first.status, 200);

  const second = await POST(new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, cwd: dirB }),
  }));
  assert.equal(second.status, 409);
});

