import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { sameSettingsDraft } = await jiti.import("./settings-draft.ts");

test("settings drafts ignore key order and absent-vs-undefined keys while keeping array order", () => {
  assert.equal(sameSettingsDraft({ a: 1, b: undefined, c: [1, 2] }, { c: [1, 2], a: 1 }), true);
  assert.equal(sameSettingsDraft({ c: [1, 2] }, { c: [2, 1] }), false);
  assert.equal(sameSettingsDraft({ a: 1 }, { a: 2 }), false);
});
