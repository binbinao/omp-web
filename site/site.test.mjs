import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const siteDir = dirname(fileURLToPath(import.meta.url));
const root = join(siteDir, "..");
const html = readFileSync(join(siteDir, "index.html"), "utf8");
const script = readFileSync(join(siteDir, "main.js"), "utf8");

test("the page points only at this repository", () => {
  assert.match(html, /https:\/\/github\.com\/binbinao\/omp-web/);
  assert.doesNotMatch(html, /agegr\/pi-web|@agegr\/pi-web|ghcr\.io\/agegr|Pi-Web-/);
  assert.doesNotMatch(script, /agegr\/pi-web|@agegr\/pi-web|ghcr\.io\/agegr|Pi-Web-/);
});

test("every local file the page links to exists", () => {
  const missing = [];
  for (const [, ref] of html.matchAll(/(?:href|src)="([^"#][^"]*)"/g)) {
    if (/^[a-z]+:/i.test(ref) || ref === "./") continue;
    if (!existsSync(join(siteDir, ref))) missing.push(ref);
  }
  assert.deepEqual(missing, []);
});

test("every line of the page has a Chinese translation", () => {
  const zhBlock = script.slice(script.indexOf("  zh: {"), script.indexOf("\n  },\n};"));
  const translated = new Set([...zhBlock.matchAll(/^\s+"?([\w.]+)"?:/gm)].map(([, key]) => key));
  const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(([, key]) => key);
  assert.ok(keys.length > 20);
  assert.deepEqual(keys.filter((key) => !translated.has(key)), []);
});

test("the copy button reads the quick-start command block", () => {
  const block = html.match(/<code id="quickstart">([\s\S]*?)<\/code>/);
  assert.ok(block);
  assert.match(block[1], /git clone https:\/\/github\.com\/binbinao\/omp-web\.git/);
  assert.match(block[1], /\nnpm run dev$/);
  assert.doesNotMatch(html, /OMP_WEB_AGENT_RUNTIME|in-process pi SDK/);
  assert.doesNotMatch(script, /OMP_WEB_AGENT_RUNTIME|in-process pi SDK|进程内 pi SDK/);
  assert.match(html, /data-copy-target="quickstart"/);
  assert.match(script, /navigator\.clipboard\.writeText\(source\.textContent\)/);
});

test("the workflow publishes the rewritten page", () => {
  const workflow = readFileSync(join(root, ".github/workflows/site-pages.yml"), "utf8");
  assert.match(workflow, /cp -R site\/\. _site\//);
  assert.match(workflow, /find _site -name '\*\.test\.mjs' -delete/);
  assert.doesNotMatch(workflow, /site\/scene/);
});
