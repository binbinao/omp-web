import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { allowFileRoot } = await jiti.import("../file-access.ts");
const { createOmpSkillsSettings, createPiSkillsSettings } = await jiti.import("./skills.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

test("omp skills adapter forwards cwd and validates allowed roots", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "omp-skills-adapter-")));
  const cwd = join(root, "allowed");
  const outside = join(root, "outside");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(outside, { recursive: true });
  allowFileRoot(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const calls = [];
  const settings = createOmpSkillsSettings({
    readSkills: async (dir) => {
      calls.push(["readSkills", dir]);
      return { skills: [], diagnostics: [] };
    },
    listedPaths: async (dir) => {
      calls.push(["listedPaths", dir]);
      return new Map();
    },
    installSkill: async (spec, globalScope, dir) => {
      calls.push(["install", spec, globalScope, dir]);
      return { code: 0, error: "" };
    },
    updateSkill: async (spec, globalScope, dir) => {
      calls.push(["update", spec, globalScope, dir]);
      return { code: 0, error: "" };
    },
  });

  assert.deepEqual(settings.capabilities, {
    write: true,
    install: true,
    update: true,
    projectScope: true,
  });
  assert.deepEqual(await settings.list({ cwd }), {
    skills: [],
    diagnostics: [],
    projectResourcesLoaded: true,
    runtime: "omp",
  });
  await assert.rejects(settings.content({ cwd, filePath: "/missing", document: null }), (error) =>
    error instanceof SettingsRefusal && error.status === 404);
  await assert.rejects(settings.setModelInvocation({ cwd, filePath: "/missing", disableModelInvocation: true }), (error) =>
    error instanceof SettingsRefusal && error.status === 404);
  assert.deepEqual(await settings.install({ package: " pkg ", scope: "global", cwd }), {
    success: true,
    output: "",
  });
  assert.deepEqual(await settings.install({ package: " pkg ", scope: "project", cwd }), {
    success: true,
    output: "",
  });
  assert.deepEqual(await settings.update({ cwd, package: "pkg", scope: "project" }), {
    success: true,
    output: "",
  });
  assert.deepEqual(calls, [
    ["readSkills", cwd],
    ["listedPaths", cwd],
    ["listedPaths", cwd],
    ["install", "pkg", true, cwd],
    ["install", "pkg", false, cwd],
    ["update", "pkg", false, cwd],
  ]);

  for (const op of [
    () => settings.list({ cwd: "" }),
    () => settings.content({ cwd: "", filePath: "/x", document: null }),
    () => settings.setModelInvocation({ cwd: "", filePath: "/x", disableModelInvocation: true }),
    () => settings.install({ package: "pkg", scope: "project", cwd: "" }),
    () => settings.update({ cwd: "", package: "pkg", scope: "project" }),
  ]) {
    await assert.rejects(op, (error) => error instanceof SettingsRefusal && error.status === 400);
  }

  for (const op of [
    () => settings.list({ cwd: outside }),
    () => settings.content({ cwd: outside, filePath: "/x", document: null }),
    () => settings.setModelInvocation({ cwd: outside, filePath: "/x", disableModelInvocation: true }),
    () => settings.install({ package: "pkg", scope: "project", cwd: outside }),
    () => settings.install({ package: "pkg", scope: "global", cwd: outside }),
    () => settings.update({ cwd: outside, package: "pkg", scope: "project" }),
  ]) {
    await assert.rejects(op, (error) => error instanceof SettingsRefusal && error.status === 403);
  }
});

test("omp skills adapter turns CLI failures into settings refusals", async (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "omp-skills-adapter-fail-")));
  allowFileRoot(cwd);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const settings = createOmpSkillsSettings({
    installSkill: async () => ({ code: 1, error: "registry down" }),
    updateSkill: async () => ({ code: 1, error: "not installed" }),
  });
  await assert.rejects(settings.install({ package: "pkg", scope: "global" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.message === "registry down");
  await assert.rejects(settings.update({ cwd, package: "pkg", scope: "global" }), (error) =>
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
