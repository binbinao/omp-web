import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const {
  builtinSlashCommands,
  filterSlashCommands,
  canRunBuiltinSlashCommandWhileStreaming,
  getBuiltinSlashCommand,
  offersBuiltinSlashCommandWhileStreaming,
} = await jiti.import("./composer-slash-commands.ts");

test("built-in slash commands exclude /side, /clone, and /reload", () => {
  const names = builtinSlashCommands().map((cmd) => cmd.name);
  assert.ok(!names.includes("side"));
  assert.ok(!names.includes("clone"));
  assert.ok(!names.includes("reload"));
  assert.ok(names.includes("compact"));
  assert.ok(names.includes("auto-compact"));
  assert.ok(names.includes("name"));
  assert.ok(names.includes("session"));
  assert.ok(names.includes("copy"));
});

test("unsupported slash commands are not matched as runnable built-ins", () => {
  assert.equal(getBuiltinSlashCommand("/side hello"), undefined);
  assert.equal(getBuiltinSlashCommand("/clone"), undefined);
  assert.equal(getBuiltinSlashCommand("/reload"), undefined);

  assert.equal(canRunBuiltinSlashCommandWhileStreaming("/side why?"), false);
  assert.equal(offersBuiltinSlashCommandWhileStreaming("/side why?"), false);
  assert.equal(offersBuiltinSlashCommandWhileStreaming("/copy"), true);
});

test("empty slash query surfaces recommended default skills first", () => {
  const commands = [
    { name: "skill:zebra", description: "z", source: "skill" },
    { name: "skill:tdd", description: "t", source: "skill" },
    { name: "skill:ask-matt", description: "a", source: "skill" },
  ];
  const names = filterSlashCommands(commands, "", (k) => k).map((c) => c.name);
  assert.deepEqual(names, ["skill:ask-matt", "skill:tdd", "skill:zebra"]);
});
