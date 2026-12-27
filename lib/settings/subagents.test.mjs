import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createOmpSubagentsSettings, createPiSubagentsSettings } = await jiti.import("./subagents.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("omp subagents adapter reads settings, refuses settings writes, and uses its dependencies", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "omp-subagents-adapter-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const calls = [];
  const source = { name: "explorer", scope: "project", enabled: true, filePath: join(cwd, "explorer.md") };
  const settings = createOmpSubagentsSettings({
    agentDir: "/agent",
    readDisabledAgents: async () => new Set(["off"]),
    listAgents: (dir, agentDir, disabled) => {
      calls.push(["list", dir, agentDir, [...disabled]]);
      return [source];
    },
    saveAgent: (dir, agentDir, scope, profile) => {
      calls.push(["save", dir, agentDir, scope, profile.name]);
      return { ...profile, scope, filePath: join(dir, "x.md") };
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
    profile: { ...source, scope: "project", filePath: join(cwd, "x.md") },
  });
  assert.deepEqual(await settings.setProfileDisabled({
    cwd,
    scope: "project",
    name: "explorer",
    enabled: false,
  }), {
    profile: { ...source, enabled: false },
  });
  assert.deepEqual(await settings.deleteProfile({ cwd, scope: "project", name: "explorer" }), { ok: true });
  assert.deepEqual(calls.map((call) => call[0]), ["list", "save", "toggle", "list", "delete"]);

  await assert.rejects(settings.listProfiles({ cwd: join(cwd, "missing") }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
});

test("pi subagents adapter reports the capability matrix", () => {
  assert.deepEqual(createPiSubagentsSettings().capabilities, {
    settingsWrite: true,
    profilesWrite: true,
    projectScope: true,
  });
});
