import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { createElement: h } = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ModelsConfig } = await jiti.import("./ModelsConfig.tsx");

test("ModelsConfig renders the read-only omp models notice referencing models.yml", () => {
  const html = renderToStaticMarkup(h(I18nProvider, { initialLocale: "en" }, h(ModelsConfig, { embedded: true, onClose: () => {} })));
  assert.match(html, /models\.yml/);
  assert.ok(!/models\.json/.test(html), "should not mention pi's models.json");
  assert.ok(!/config-button-primary/.test(html), "should not render a Save button");
});
