import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./OmpAgentsPanel.tsx", import.meta.url), "utf8");

test("OmpAgentsPanel populates draft when initial profile is selected", () => {
  assert.match(source, /useEffect\(\(\) => \{\s*if \(!creating && selected && !dirty\) \{\s*setDraft\(draftOf\(selected\)\);\s*\}\s*\}, \[creating, selected, dirty\]\)/);
});

test("OmpAgentsPanel disallows renaming in edit mode so no duplicate file is left behind", () => {
  assert.match(source, /aria-label=\{t\("agents\.name"\)\}[\s\S]*?disabled=\{saving \|\| !creating\}|disabled=\{saving \|\| !creating\}[\s\S]*?aria-label=\{t\("agents\.name"\)\}/);
});

test("OmpAgentsPanel resets selection and draft cleanly on delete", () => {
  assert.match(source, /setSelectedKey\(next \? profileKey\(next\) : null\);/);
  assert.match(source, /setDraft\(next \? draftOf\(next\) : \{ name: "", description: "", tools: "", systemPrompt: "" \}\);/);
});
