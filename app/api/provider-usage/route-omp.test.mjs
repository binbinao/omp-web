import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { POST } = await jiti.import("./query/route.ts");

test("POST /api/provider-usage/query refuses with 409 under omp without reading pi agent dir", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "omp-provider-usage-"));
  const prevRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_WEB_AGENT_RUNTIME;
  process.env.PI_CODING_AGENT_DIR = join(root, "nonexistent-pi-agent");
  t.after(async () => {
    if (prevRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = prevRuntime;
    if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
    await rm(root, { recursive: true, force: true });
  });

  const res = await POST(
    new Request("http://localhost/api/provider-usage/query", {
      method: "POST",
      headers: { host: "localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: "openrouter" }),
    }),
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "omp-runtime");
});
