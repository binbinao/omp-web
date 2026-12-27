import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createOmpPluginsSettings, createPiPluginsSettings } = await jiti.import("./plugins.ts");
const { SettingsRefusal } = await jiti.import("./types.ts");

const EMPTY_PLUGINS = {
  packages: [],
  standaloneExtensions: [],
  totals: { extensions: 0, skills: 0, prompts: 0, themes: 0 },
  diagnostics: [],
  projectResourcesLoaded: true,
  runtime: "omp",
};

test("omp plugins adapter exposes its capabilities and whitelists CLI actions", async () => {
  const actions = [];
  const settings = createOmpPluginsSettings({
    readPlugins: async () => EMPTY_PLUGINS,
    runAction: async (action, source) => {
      actions.push([action, source]);
      return { code: 0, error: "" };
    },
  });

  assert.deepEqual(settings.capabilities, { write: true, projectScope: false });
  assert.deepEqual(await settings.list({ cwd: "/ignored" }), EMPTY_PLUGINS);
  assert.deepEqual(await settings.act({ action: "update", source: "pkg" }), EMPTY_PLUGINS);
  assert.deepEqual(actions, [["update", "pkg"]]);

  await assert.rejects(settings.act({ action: "disable-extension", path: "/x" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400);
  await assert.rejects(settings.act({ action: "install", source: "pkg", scope: "project" }), (error) =>
    error instanceof SettingsRefusal && error.status === 400 && error.message.includes("no project scope"));
  assert.deepEqual(await settings.checkUpdates({ cwd: "/ignored" }), { updates: [] });
});

test("omp plugins adapter reports per-package results and remove 404", async () => {
  const settings = createOmpPluginsSettings({
    readPlugins: async () => EMPTY_PLUGINS,
    runAction: async (action, source) => {
      if (action === "remove" && source === "missing") return { code: 1, error: "not installed" };
      return { code: 0, error: source === "bad" ? "failed" : "" };
    },
  });
  assert.deepEqual(await settings.act({
    action: "disable",
    packages: [{ source: "pkg", scope: "global" }, { source: "bad", scope: "global" }],
  }), {
    ...EMPTY_PLUGINS,
    results: [
      { source: "pkg", scope: "global" },
      { source: "bad", scope: "global", error: "failed" },
    ],
  });
  await assert.rejects(settings.act({ action: "remove", source: "missing" }), (error) =>
    error instanceof SettingsRefusal && error.status === 404);
});

test("pi plugins adapter reports the capability matrix", () => {
  assert.deepEqual(createPiPluginsSettings().capabilities, { write: true, projectScope: true });
});
