import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const {
  BUILTIN_SLASH_COMMANDS,
  builtinSlashCommands,
  filterSlashCommands,
  canRunBuiltinSlashCommandWhileStreaming,
  getBuiltinSlashCommand,
  offersBuiltinSlashCommandWhileStreaming,
} = await jiti.import("./composer-slash-commands.ts");

test("omp runtime excludes /side, /clone, and /reload from built-in slash commands", () => {
  const piNames = builtinSlashCommands("pi").map((cmd) => cmd.name);
  assert.deepEqual(piNames, BUILTIN_SLASH_COMMANDS.map((cmd) => cmd.name));
  assert.ok(piNames.includes("side"));
  assert.ok(piNames.includes("clone"));
  assert.ok(piNames.includes("reload"));

  const ompNames = builtinSlashCommands("omp").map((cmd) => cmd.name);
  assert.ok(!ompNames.includes("side"));
  assert.ok(!ompNames.includes("clone"));
  assert.ok(!ompNames.includes("reload"));
  assert.ok(ompNames.includes("compact"));
  assert.ok(ompNames.includes("name"));
  assert.ok(ompNames.includes("session"));
  assert.ok(ompNames.includes("copy"));
});

test("omp runtime does not match /side, /clone, or /reload as runnable built-ins", () => {
  assert.equal(getBuiltinSlashCommand("/side hello", "pi")?.name, "side");
  assert.equal(getBuiltinSlashCommand("/side hello", "omp"), undefined);
  assert.equal(getBuiltinSlashCommand("/clone", "omp"), undefined);
  assert.equal(getBuiltinSlashCommand("/reload", "omp"), undefined);

  assert.equal(canRunBuiltinSlashCommandWhileStreaming("/side why?", "pi"), true);
  assert.equal(canRunBuiltinSlashCommandWhileStreaming("/side why?", "omp"), false);
  assert.equal(offersBuiltinSlashCommandWhileStreaming("/side why?", "omp"), false);
  assert.equal(offersBuiltinSlashCommandWhileStreaming("/copy", "omp"), true);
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
