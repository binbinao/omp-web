import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(root, ".agents/skills.manifest.json"), "utf8"));
const dir = join(root, ".agents/skills");

test("默认技能目录与清单一致", () => {
  assert.equal(manifest.source, "binbinao/mattpocock-skills-zh-CN");
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.equal(manifest.skills.length, 30);
  assert.deepEqual(readdirSync(dir).sort(), [...manifest.skills].sort());
});

test("每个默认技能都有有效的 SKILL.md 前置信息", () => {
  for (const name of manifest.skills) {
    const file = join(dir, name, "SKILL.md");
    assert.ok(existsSync(file), `${name} 缺少 SKILL.md`);
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, "utf8"));
    assert.ok(fm, `${name} 缺少前置信息`);
    assert.match(fm[1], new RegExp(`^name:\\s*["']?${name}["']?\\s*$`, "m"), `${name} 的 name 不匹配`);
    assert.match(fm[1], /^description:\s*\S/m, `${name} 缺少 description`);
  }
});

test(".agents/skills 被 git 跟踪而不是忽略", () => {
  const ignore = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
  assert.ok(!ignore.includes("/.agents/") && !ignore.includes(".agents/"));
});
