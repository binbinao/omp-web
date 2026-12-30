import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("../hooks/useI18n.tsx");
const { OmpSkillsPanel } = await jiti.import("./OmpSkillsPanel.tsx");
const { OmpAgentsPanel } = await jiti.import("./OmpAgentsPanel.tsx");
const { OmpPluginsPanel } = await jiti.import("./OmpPluginsPanel.tsx");

test("OmpSkillsPanel, OmpAgentsPanel, and OmpPluginsPanel do not render unsupported reload triggers", () => {
  const props = { cwd: "/project", sessionId: "s1", onClose: () => {} };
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
