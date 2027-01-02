import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  deleteOmpAgent,
  readDisabledOmpAgents,
  saveOmpAgent,
} = await jiti.import("./subagents-omp.ts");

test("deleteOmpAgent rejects path traversal and invalid names", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "omp-subagents-delete-")));
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  const target = join(root, "victim.md");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(target, "keep me");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  for (const bad of ["", "   ", ".", "..", "../victim", "a/b", "a\\b"]) {
    assert.throws(() => deleteOmpAgent(cwd, agentDir, "project", bad), /Invalid agent name/);
  }
  assert.ok(existsSync(target));
});

test("saveOmpAgent preserves the current disabled state in its return value", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "omp-subagents-save-")));
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const saved = saveOmpAgent(
    cwd,
    agentDir,
    "project",
    {
      name: "explorer",
      displayName: "explorer",
      description: "Explores",
      systemPrompt: "Look around.",
      tools: ["read"],
      loadSkills: false,
      loadExtensions: false,
      inheritContext: false,
      runInBackground: false,
      promptMode: "replace",
      enabled: true,
    },
    new Set(["explorer"]),
  );
  assert.equal(saved.enabled, false);
});

test("readDisabledOmpAgents returns an empty set on malformed or empty JSON", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "omp-subagents-json-")));
  const fakeOmp = join(root, "fake-omp.sh");
  writeFileSync(fakeOmp, "#!/bin/sh\nprintf 'not-valid-json'\nexit 0\n");
  chmodSync(fakeOmp, 0o755);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const disabled = await readDisabledOmpAgents({
    ...process.env,
    OMP_WEB_OMP_BINARY: fakeOmp,
  });
  assert.deepEqual([...disabled], []);
});
