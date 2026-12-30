import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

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

test("SkillsConfig renders OmpSkillsPanel without pi-only sessionId or onReloaded props", () => {
  assert.match(skillsConfig, /<OmpSkillsPanel embedded=\{embedded\} cwd=\{cwd\} onClose=\{onClose\} \/>/);
});

test("OmpModelsNotice uses composite React key providerName:id", () => {
  assert.match(modelsNotice, /key=\{`\$\{model\.providerName\}:\$\{model\.id\}`\}/);
});

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { OmpSkillsPanel } = await jiti.import("./OmpSkillsPanel.tsx");
const { OmpAgentsPanel } = await jiti.import("./OmpAgentsPanel.tsx");
const { OmpPluginsPanel } = await jiti.import("./OmpPluginsPanel.tsx");

test("OmpSkillsPanel, OmpAgentsPanel, and OmpPluginsPanel do not render unsupported reload triggers", () => {
  const props = { embedded: false, cwd: "/project", onClose: () => {} };
  for (const [name, Component] of [
    ["OmpSkillsPanel", OmpSkillsPanel],
    ["OmpAgentsPanel", OmpAgentsPanel],
    ["OmpPluginsPanel", OmpPluginsPanel],
  ]) {
    const html = renderToStaticMarkup(
      React.createElement(I18nProvider, { initialLocale: "en" }, React.createElement(Component, props)),
    );
    assert.ok(!/Reload session|agents\.reloadSession|agents\.reloadRequired/i.test(html), `${name} should not render reload trigger`);
  }
});
