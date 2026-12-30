import assert from "node:assert/strict";
import test from "node:test";
import { refusal, renderSession, sessionRead } from "./__fixtures__/agent-session-harness.mjs";

test("handleToolPresetChange reverts optimistic toolPreset and surfaces an error notice when set_tools fails", async (t) => {
  const session = await renderSession(t, {
    server: {
      commands: {
        set_tools: () => refusal("tools are chosen when a session is created", 400),
      },
    },
  });

  assert.equal(session.hook.result.toolPreset, "configured");
  await session.hook.result.handleToolPresetChange("readonly");
  await session.step();

  assert.equal(session.hook.result.toolPreset, "configured");
  assert.deepEqual(session.notices(), [
    { type: "error", message: "tools are chosen when a session is created" },
  ]);
});

test("omp runtime disables canForkMissingCwd, startSideChat, and /clone, /side, /reload", async (t) => {
  const session = await renderSession(t, {
    props: { runtime: "omp" },
    server: {
      models: {
        models: { "local:m": "M" },
        modelList: [{ id: "m", name: "M", provider: "local", providerName: "Local" }],
        missingCwd: "/gone/project",
        capabilities: { configWrite: false },
      },
      read: (sid) => sessionRead(sid, { leafId: "leaf-1" }),
      commands: {
        clone: () => { throw new Error("clone should not be called under omp"); },
        reload: () => { throw new Error("reload should not be called under omp"); },
      },
    },
  });

  assert.equal(session.hook.result.configWrite, false);
  assert.equal(session.hook.result.canForkMissingCwd, false);

  const sideError = await session.hook.result.startSideChat("question");
  assert.equal(typeof sideError, "string");
  assert.ok(sideError.length > 0);

  const cloneResult = await session.hook.result.handleBuiltinSlashCommand("/clone");
  assert.equal(cloneResult.handled, true);
  assert.equal(typeof cloneResult.error, "string");

  const sideResult = await session.hook.result.handleBuiltinSlashCommand("/side hello");
  assert.equal(sideResult.handled, true);
  assert.equal(typeof sideResult.error, "string");

  const reloadResult = await session.hook.result.handleBuiltinSlashCommand("/reload");
  assert.equal(reloadResult.handled, true);
  assert.equal(typeof reloadResult.error, "string");

  assert.deepEqual(session.commands(), []);
});
