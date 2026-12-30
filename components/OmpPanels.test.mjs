import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const skillsPanel = await readFile(new URL("./OmpSkillsPanel.tsx", import.meta.url), "utf8");
const pluginsPanel = await readFile(new URL("./OmpPluginsPanel.tsx", import.meta.url), "utf8");
const skillsConfig = await readFile(new URL("./SkillsConfig.tsx", import.meta.url), "utf8");
const modelsNotice = await readFile(new URL("./OmpModelsNotice.tsx", import.meta.url), "utf8");

test("OmpSkillsPanel wires openDetail() on Add button and item click for mobile viewports", () => {
  assert.match(skillsPanel, /useConfigDetailNavigation/);
  assert.match(skillsPanel, /const \{ openDetail \} = useConfigDetailNavigation\(\);/);
  assert.match(skillsPanel, /<ConfigListAction active=\{adding\} onClick=\{\(\) => \{[^\n]*openDetail\(\);[^\n]*\}\}>/);
  assert.match(skillsPanel, /<ConfigSidebarItem[\s\S]*?onClick=\{\(\) => \{[\s\S]*?openDetail\(\);\s*\}\}/);
});

test("OmpPluginsPanel wires openDetail() on Add button and item click for mobile viewports", () => {
  assert.match(pluginsPanel, /const \{ openDetail \} = useConfigDetailNavigation\(\);/);
  assert.match(pluginsPanel, /<ConfigListAction active=\{adding\} onClick=\{\(\) => \{[\s\S]*?openDetail\(\);[\s\S]*?\}\}>/);
  assert.match(pluginsPanel, /<ConfigSidebarItem[\s\S]*?onClick=\{\(\) => \{[\s\S]*?openDetail\(\);[\s\S]*?\}\}>/);
});

test("SkillsConfig passes onReloaded to OmpSkillsPanel", () => {
  assert.match(skillsConfig, /<OmpSkillsPanel[^>]*onReloaded=\{onReloaded\}/);
});

test("OmpModelsNotice uses composite React key providerName:id", () => {
  assert.match(modelsNotice, /key=\{`\$\{model\.providerName\}:\$\{model\.id\}`\}/);
});
