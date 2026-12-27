import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
});
const { POST } = await jiti.import("./[id]/route.ts");

test("set_tools is refused under the omp runtime without touching the session", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-web-omp-set-tools-"));
  const sessionFile = join(dir, "session.jsonl");
  await writeFile(sessionFile, "original\n");
  const previousRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  process.env.PI_WEB_AGENT_RUNTIME = "omp";
  const previousSessions = globalThis.__piSessions;
  let sends = 0;
  const registry = new Map([["live-omp", {
    runtime: "omp",
    isAlive: () => true,
    sessionFile,
    send: async () => {
      sends += 1;
      return {};
    },
  }]]);
  globalThis.__piSessions = registry;
  t.after(async () => {
    if (previousRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = previousRuntime;
    globalThis.__piSessions = previousSessions;
    await rm(dir, { recursive: true, force: true });
  });

  const post = async (id) => {
    const response = await POST(
      new Request(`http://localhost/api/agent/${id}`, {
        method: "POST",
        body: JSON.stringify({ type: "set_tools", toolNames: ["read"] }),
      }),
      { params: Promise.resolve({ id }) },
    );
    return { status: response.status, body: await response.json() };
  };

  assert.deepEqual(await post("live-omp"), {
    status: 400,
    body: { error: "Unsupported command: set_tools" },
  });
  assert.deepEqual(await post("no-such-session"), {
    status: 400,
    body: { error: "Unsupported command: set_tools" },
  });
  assert.equal(sends, 0);
  assert.equal(await readFile(sessionFile, "utf8"), "original\n");
  assert.equal(globalThis.__piSessions.size, 1, "no session was started for the unknown id");
});
