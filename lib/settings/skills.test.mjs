import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createOmpSkillsSettings, createPiSkillsSettings } = await jiti.import("./skills.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("omp skills adapter reports its capabilities and CLI-backed actions", async () => {
  const calls = [];
  const settings = createOmpSkillsSettings({
    readSkills: async () => ({ skills: [], diagnostics: [] }),
    listedPaths: async () => new Map(),
    installSkill: async (spec, globalScope, cwd) => {
      calls.push(["install", spec, globalScope, cwd]);
      return { code: 0, error: "" };
    },
    updateSkill: async (spec, globalScope, cwd) => {
      calls.push(["update", spec, globalScope, cwd]);
      return { code: 0, error: "" };
    },
  });

  assert.deepEqual(settings.capabilities, {
    write: true,
    install: true,
    update: true,
    projectScope: true,
  });
  assert.deepEqual(await settings.list({ cwd: "" }), {
    skills: [],
    diagnostics: [],
    projectResourcesLoaded: true,
    runtime: "omp",
  });
  await assert.rejects(settings.content({ cwd: "/tmp", filePath: "/missing", document: null }), (error) =>
    error instanceof SettingsRefusal && error.status === 404);
  assert.deepEqual(await settings.install({ package: " pkg ", scope: "global", cwd: "/tmp" }), {
    success: true,
    output: "",
  });
  assert.deepEqual(await settings.update({ cwd: "/tmp", package: "pkg", scope: "project" }), {
    success: true,
    output: "",
  });
  assert.deepEqual(calls, [
    ["install", "pkg", true, "/tmp"],
    ["update", "pkg", false, "/tmp"],
  ]);
});

test("omp skills adapter turns CLI failures into settings refusals", async () => {
  const settings = createOmpSkillsSettings({
    installSkill: async () => ({ code: 1, error: "registry down" }),
    updateSkill: async () => ({ code: 1, error: "not installed" }),
  });
  await assert.rejects(settings.install({ package: "pkg" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.message === "registry down");
  await assert.rejects(settings.update({ cwd: "/tmp", package: "pkg", scope: "global" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.message === "not installed");
});

test("pi skills adapter reports the same capabilities", () => {
  assert.deepEqual(createPiSkillsSettings().capabilities, {
    write: true,
    install: true,
    update: true,
    projectScope: true,
  });
});
