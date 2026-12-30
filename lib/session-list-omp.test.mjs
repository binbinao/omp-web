// The sidebar's catalogue under the omp runtime: omp writes title-first files
// into omp's own sessions directory, so the listing must scan that directory
// and read those files (title slot on line 1, header on line 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const jiti = createJiti(import.meta.url, { moduleCache: false });

const root = mkdtempSync(join(tmpdir(), "omp-list-"));
const projectDir = join(root, "sessions", "-proj");
mkdirSync(projectDir, { recursive: true });
const ompFile = join(
  projectDir,
  "2026-12-27T03-50-59-131Z_01a2b59f-813b-7604-976e-cc588ddce80a.jsonl",
);
const piFile = join(projectDir, "2026-12-26T12-00-00-000Z_01a2b59e-813b-7604-976e-cc588ddce80b.jsonl");
const ompId = "01a2b59f-813b-7604-976e-cc588ddce80a";
const piId = "01a2b59e-813b-7604-976e-cc588ddce80b";

process.env.PI_WEB_AGENT_RUNTIME = "omp";
process.env.PI_CODING_AGENT_DIR = root;

// Title slot (line 1), then the header (line 2), then two messages.
writeFileSync(ompFile, [
  JSON.stringify({ type: "title", v: 1, title: "Greetings", updatedAt: "2026-12-27T03:50:59.131Z", pad: "  " }),
  JSON.stringify({ type: "session", version: 3, id: ompId, timestamp: "2026-12-27T03:50:59.131Z", cwd: "/tmp/proj" }),
  JSON.stringify({ type: "message", id: "e1", parentId: null, timestamp: "2026-12-27T03:50:59.131Z", message: { role: "user", content: [{ type: "text", text: "hello" }] } }),
  JSON.stringify({ type: "message", id: "e2", parentId: "e1", timestamp: "2026-12-27T03:51:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "hi there" }] } }),
  "",
].join("\n"));

// A pi-shaped file in the same directory: header on line 1.
writeFileSync(piFile, [
  JSON.stringify({ type: "session", version: 3, id: piId, timestamp: "2026-12-26T12:00:00.000Z", cwd: "/tmp/proj" }),
  JSON.stringify({ type: "message", id: "p1", parentId: null, timestamp: "2026-12-26T12:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "pi session" }] } }),
  "",
].join("\n"));

const {
  listAllSessions,
  listSessionSummaries,
  readSessionHeader,
  resolveSessionPath,
} = await jiti.import("./session-reader.ts");

test("the listing scans omp's sessions directory and reads title-first files", async () => {
  const all = await listAllSessions({ force: true });
  assert.equal(all.length, 2);
  const omp = all.find((s) => s.id === ompId);
  assert.ok(omp, "omp session listed");
  assert.equal(omp.cwd, "/tmp/proj");
  assert.equal(omp.name, "Greetings", "name comes from the title slot");
  assert.equal(omp.firstMessage, "hello");
  assert.equal(omp.messageCount, 2);
  const pi = all.find((s) => s.id === piId);
  assert.ok(pi, "pi-shaped file in the same directory still lists");
});

test("the summary pass lists omp sessions with header metadata", async () => {
  const summaries = await listSessionSummaries();
  const omp = summaries.find((s) => s.id === ompId);
  assert.ok(omp, "omp session in summaries");
  assert.equal(omp.cwd, "/tmp/proj");
});

test("readSessionHeader and resolveSessionPath accept title-first files", async () => {
  const header = readSessionHeader(ompFile);
  assert.equal(header?.id, ompId);
  assert.equal(header?.cwd, "/tmp/proj");
  assert.equal(await resolveSessionPath(ompId), ompFile);
  // The pi-shaped header still reads as before.
  assert.equal(readSessionHeader(piFile)?.id, piId);
});

test("listAllSessions scans Linux XDG omp sessions directory when XDG_DATA_HOME/omp exists", async (t) => {
  if (process.platform !== "linux") {
    t.skip("XDG omp session redirect only applies on Linux");
    return;
  }
  const xdgRoot = mkdtempSync(join(tmpdir(), "omp-xdg-"));
  const xdgSessionsProject = join(xdgRoot, "omp", "sessions", "-xdg-proj");
  mkdirSync(xdgSessionsProject, { recursive: true });
  const xdgId = "01a2b59f-813b-7604-976e-cc588ddce80c";
  const xdgFile = join(
    xdgSessionsProject,
    `2026-12-28T03-50-59-131Z_${xdgId}.jsonl`,
  );
  writeFileSync(xdgFile, [
    JSON.stringify({ type: "title", v: 1, title: "XDG Session", updatedAt: "2026-12-28T03:50:59.131Z" }),
    JSON.stringify({ type: "session", version: 3, id: xdgId, timestamp: "2026-12-28T03:50:59.131Z", cwd: "/tmp/xdg-proj" }),
    JSON.stringify({ type: "message", id: "x1", parentId: null, timestamp: "2026-12-28T03:50:59.131Z", message: { role: "user", content: [{ type: "text", text: "from xdg" }] } }),
    "",
  ].join("\n"));

  const previousXdg = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = xdgRoot;
  try {
    const all = await listAllSessions({ force: true });
    const found = all.find((s) => s.id === xdgId);
    assert.ok(found, "expected XDG omp session to be listed");
    assert.equal(found.name, "XDG Session");
    assert.equal(found.firstMessage, "from xdg");
  } finally {
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    rmSync(xdgRoot, { recursive: true, force: true });
  }
});

test.after(() => {
  rmSync(root, { recursive: true, force: true });
});
