import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { createJiti } from "jiti";
import { getPackageDir } from "@earendil-works/pi-coding-agent";

const { readInterruptKeys } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./pi-keybindings.ts");
// Not exported by the package: the reader is held to what pi itself makes of each file.
const { KeybindingsManager } = await import(pathToFileURL(join(getPackageDir(), "dist/core/keybindings.js")).href);

test("reads app.interrupt as pi does", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-web-keybindings-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "keybindings.json");
  assert.deepEqual(readInterruptKeys(path), ["escape"], "no file");

  const files = [
    ['{"app.interrupt": "ctrl+shift+x"}', ["ctrl+shift+x"]],
    ['{"app.interrupt": ["escape", "f8"]}', ["escape", "f8"]],
    ['{"app.interrupt": []}', []],
    ['\uFEFF{"app.interrupt": "f8"}', ["f8"]],
    ['{"interrupt": "f8"}', ["f8"]],
    ['{"interrupt": "f8", "app.interrupt": "f9"}', ["f9"]],
    ['{"app.clear": "f8"}', ["escape"]],
    ['{"app.interrupt": "cmd+x"}', ["escape"]],
    ['{"app.interrupt": ["f8", "nonsense"]}', ["escape"]],
    ['{"app.interrupt": null}', ["escape"]],
    ["[]", ["escape"]],
    ["{", ["escape"]],
  ];
  for (const [content, expected] of files) {
    await writeFile(path, content);
    assert.deepEqual(readInterruptKeys(path), expected, content);
    assert.deepEqual(KeybindingsManager.create(dir).getKeys("app.interrupt"), expected, `pi: ${content}`);
  }
});

test("readInterruptKeys() defaults to settingsAgentDir() under omp runtime", async (t) => {
  const ompDir = await mkdtemp(join(tmpdir(), "omp-web-keybindings-omp-"));
  const piDir = await mkdtemp(join(tmpdir(), "omp-web-keybindings-pi-"));
  t.after(async () => {
    await rm(ompDir, { recursive: true, force: true });
    await rm(piDir, { recursive: true, force: true });
  });

  await writeFile(join(ompDir, "keybindings.json"), '{"app.interrupt": "ctrl+shift+k"}');
  await writeFile(join(piDir, "keybindings.json"), '{"app.interrupt": "f9"}');

  const prevRuntime = process.env.PI_WEB_AGENT_RUNTIME;
  const prevOmpDir = process.env.PI_WEB_OMP_AGENT_DIR;
  const prevPiDir = process.env.PI_CODING_AGENT_DIR;
  t.after(() => {
    if (prevRuntime === undefined) delete process.env.PI_WEB_AGENT_RUNTIME;
    else process.env.PI_WEB_AGENT_RUNTIME = prevRuntime;
    if (prevOmpDir === undefined) delete process.env.PI_WEB_OMP_AGENT_DIR;
    else process.env.PI_WEB_OMP_AGENT_DIR = prevOmpDir;
    if (prevPiDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevPiDir;
  });

  process.env.PI_WEB_OMP_AGENT_DIR = ompDir;
  process.env.PI_CODING_AGENT_DIR = piDir;
  delete process.env.PI_WEB_AGENT_RUNTIME;
  assert.deepEqual(readInterruptKeys(), ["ctrl+shift+k"]);

  process.env.PI_WEB_AGENT_RUNTIME = "pi";
  assert.deepEqual(readInterruptKeys(), ["f9"]);
});

