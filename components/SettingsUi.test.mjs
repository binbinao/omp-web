import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const configSources = await Promise.all(
  ["OmpSkillsPanel", "OmpAgentsPanel", "OmpPluginsPanel", "McpConfig"].map(async (name) => [
    name,
    await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8"),
  ]),
);

test("every add pane chooses its scope in one place: the save target under its title", async () => {
  const sources = Object.fromEntries(configSources);
  const mcpAddServer = await readFile(new URL("./McpAddServer.tsx", import.meta.url), "utf8");
  assert.match(mcpAddServer, /<ConfigSaveTarget[\s\S]*?label=\{t\("config\.saveTo"\)\}[\s\S]*?path=\{/, "McpAddServer");
  const panels = {
    OmpSkillsPanel: sources.OmpSkillsPanel,
    OmpPluginsPanel: sources.OmpPluginsPanel,
    OmpAgentsPanel: sources.OmpAgentsPanel,
    McpAddServer: mcpAddServer,
  };
  for (const [name, source] of Object.entries(panels)) {
    assert.ok(source, name);
    assert.doesNotMatch(source, /<ConfigScopeSwitch/, `${name} uses the shared row, not a switch of its own`);
  }
});

test("the MCP panel's reasons are visible text, never only a tooltip", () => {
  const mcp = Object.fromEntries(configSources).McpConfig;
  // The panel's own title is the only one: no reason hides in a tooltip.
  assert.deepEqual(mcp.match(/\btitle=\{[^}]*\}/g), ['title={t("settings.mcp")}']);
});
