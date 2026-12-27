import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { FontSettings } = await jiti.import("./FontSettings.tsx");

const h = React.createElement;

function render() {
  return renderToStaticMarkup(h(I18nProvider, null, h(FontSettings)));
}

test("each font row offers a family dropdown with Default, curated names and Custom", () => {
  const html = render();
  const selects = [...html.matchAll(/<select id="settings-font-(ui|mono)"[^>]*>([\s\S]*?)<\/select>/g)];
  assert.equal(selects.length, 2, "both rows render a select");
  const [uiBody, monoBody] = selects.map((match) => match[2]);
  for (const body of [uiBody, monoBody]) {
    assert.match(body, /<option value="" selected="">Default \(system font\)<\/option>/);
    assert.match(body, /<option value="__custom__">Custom…<\/option>/);
  }
  assert.match(uiBody, /<option value="Inter">/);
  assert.match(uiBody, /<option value="PingFang SC">/);
  assert.match(monoBody, /<option value="JetBrains Mono">/);
  assert.match(monoBody, /<option value="ui-monospace">/);
});

test("no free-text field shows while the dropdown is active", () => {
  const html = render();
  assert.doesNotMatch(html, /<input[^>]*id="settings-font-(ui|mono)"[^>]*type="text"/);
});

test("the weight slider keeps its range and both resets stay disabled at defaults", () => {
  const html = render();
  assert.equal([...html.matchAll(/id="settings-font-(ui|mono)-weight"/g)].length, 2);
  assert.match(html, /min="100" max="600" step="100"/);
  const resets = [...html.matchAll(/<button[^>]*aria-label="Reset (interface|monospace) font"[^>]*>/g)];
  assert.equal(resets.length, 2, "both rows have a reset");
  for (const [button] of resets) assert.match(button, /disabled=""/);
});
