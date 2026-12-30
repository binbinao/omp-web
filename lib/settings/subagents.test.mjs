import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { allowFileRoot } = await jiti.import("../file-access.ts");
const { createOmpSubagentsSettings, createPiSubagentsSettings } = await jiti.import("./subagents.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("omp subagents adapter reads settings, refuses settings writes, and uses its dependencies", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "omp-subagents-adapter-")));
  const cwd = join(root, "allowed");
  const outside = join(root, "outside");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(outside, { recursive: true });
  allowFileRoot(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const calls = [];
  const source = { name: "explorer", scope: "project", enabled: true, filePath: join(cwd, "explorer.md") };
  const settings = createOmpSubagentsSettings({
    agentDir: "/agent",
    readDisabledAgents: async () => new Set(["off", "explorer"]),
    listAgents: (dir, agentDir, disabled) => {
      calls.push(["list", dir, agentDir, [...disabled]]);
      return [source];
    },
    saveAgent: (dir, agentDir, scope, profile, disabled) => {
      calls.push(["save", dir, agentDir, scope, profile.name, [...(disabled ?? [])]]);
      return { ...profile, scope, filePath: join(dir, "x.md"), enabled: !(disabled?.has(profile.name)) };
    },
    deleteAgent: (dir, agentDir, scope, name) => {
      calls.push(["delete", dir, agentDir, scope, name]);
    },
    setAgentDisabled: async (name, disabled) => {
      calls.push(["toggle", name, disabled]);
    },
  });

  assert.deepEqual(settings.capabilities, {
    settingsWrite: false,
    profilesWrite: true,
    projectScope: true,
  });
  assert.deepEqual(await settings.readSettings(), { enabled: true, maxConcurrent: 10, runtime: "omp" });
  assert.ok(settings.settingsWriteRefusal instanceof SettingsRefusal);
  assert.equal(settings.settingsWriteRefusal.status, 400);
  await assert.rejects(settings.writeSettings({ enabled: false }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);

  assert.deepEqual(await settings.listProfiles({ cwd }), { profiles: [source] });
  assert.deepEqual(await settings.saveProfile({
    cwd,
    scope: "project",
    profile: { ...source, scope: undefined, filePath: undefined },
  }), {
    profile: { ...source, scope: "project", filePath: join(cwd, "x.md"), enabled: false },
  });
  assert.deepEqual(await settings.setProfileDisabled({
    cwd,
    scope: "project",
    name: "explorer",
    enabled: false,
  }), {
    profile: { ...source, enabled: false },
  });
  await assert.rejects(settings.setProfileDisabled({
    cwd,
    scope: "project",
    name: "missing",
    enabled: false,
  }), (error) => error instanceof SettingsRefusal && error.status === 404);
  assert.deepEqual(await settings.deleteProfile({ cwd, scope: "project", name: "explorer" }), { ok: true });
  // 404 on "missing" must not call setAgentDisabled
  assert.deepEqual(calls.map((call) => call[0]), ["list", "save", "list", "toggle", "list", "delete"]);

  await assert.rejects(settings.listProfiles({ cwd: join(cwd, "missing") }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
  for (const op of [
    () => settings.listProfiles({ cwd: outside }),
    () => settings.saveProfile({ cwd: outside, scope: "project", profile: { ...source } }),
    () => settings.setProfileDisabled({ cwd: outside, scope: "project", name: "explorer", enabled: false }),
    () => settings.deleteProfile({ cwd: outside, scope: "project", name: "explorer" }),
  ]) {
    await assert.rejects(op, (error) => error instanceof SettingsRefusal && error.status === 403);
  }
});

test("pi subagents adapter reports the capability matrix", () => {
  assert.deepEqual(createPiSubagentsSettings().capabilities, {
    settingsWrite: true,
    profilesWrite: true,
    projectScope: true,
  });
});
