// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const paths = await jiti.import("./paths.ts");
const HOME = "/fake/home";
const TEMP = "/fake/temp";

const PROJECT_CASES = [
  ["a home-relative cwd becomes -<relative>", "/fake/home/work", "-work"],
  ["a cwd under the temp root becomes -tmp-<relative>", "/fake/home/AppData/Local/Temp/x", "-tmp-x"],
  ["a cwd outside home and temp becomes --<path>--", "/srv/app", "--srv-app--"],
  ["separators inside the relative path become dashes", "/fake/home/a/b:c\\d", "-a-b-c-d"],
  ["the home directory itself encodes to a bare dash", HOME, "-"],
];

for (const [name, cwd, expected] of PROJECT_CASES) {
  test(name, () => {
    const temp = cwd === TEMP ? TEMP : cwd.startsWith("/fake/home/AppData") ? "/fake/home/AppData/Local/Temp" : TEMP;
    assert.equal(paths.encodeOmpProjectDirName(cwd, HOME, temp), expected);
  });
}

const AGENT_CASES = [
  ["default agent directory", {}, HOME, "/fake/home/.omp/agent"],
  ["PI_CODING_AGENT_DIR wins", { PI_CODING_AGENT_DIR: "/custom/agent" }, HOME, "/custom/agent"],
  ["OMP_PROFILE derives under profiles/ and ignores the override", { OMP_PROFILE: "work", PI_CODING_AGENT_DIR: "/custom/agent" }, HOME, "/fake/home/.omp/profiles/work/agent"],
  ["PI_PROFILE is the fallback profile name", { PI_PROFILE: "alt" }, HOME, "/fake/home/.omp/profiles/alt/agent"],
  ["an absolute PI_CONFIG_DIR replaces the home prefix", { PI_CONFIG_DIR: "/etc/omp" }, HOME, "/etc/omp/agent"],
];

for (const [name, env, home, expected] of AGENT_CASES) {
  test(name, () => {
    assert.equal(paths.resolveOmpAgentDir(env, home), expected);
  });
}

test("config root defaults to ~/.omp", () => {
  assert.equal(paths.resolveOmpConfigRoot({}, HOME), "/fake/home/.omp");
});

test("a relative PI_CONFIG_DIR is relative to home", () => {
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "cfg" }, HOME), "/fake/home/cfg");
});

test("an absolute PI_CONFIG_DIR is used as is", () => {
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "/etc/omp" }, HOME), "/etc/omp");
});

test("off Linux session storage stays under the agent directory", () => {
  assert.equal(paths.resolveOmpSessionsDir("/fake/home/.omp/agent", { XDG_DATA_HOME: "/fake/xdg" }, HOME, "darwin"), "/fake/home/.omp/agent/sessions");
});

test("Linux without an XDG data app directory stays under the agent directory", () => {
  assert.equal(paths.resolveOmpSessionsDir("/fake/home/.omp/agent", { XDG_DATA_HOME: "/fake/xdg" }, HOME, "linux"), "/fake/home/.omp/agent/sessions");
});

test("Linux adopts an existing XDG data app directory and drops the agent level", () => {
  const xdg = fs.mkdtempSync(path.join(os.tmpdir(), "omp-xdg-"));
  fs.mkdirSync(path.join(xdg, "omp"));
  try {
    assert.equal(paths.resolveOmpSessionsDir("/fake/home/.omp/agent", { XDG_DATA_HOME: xdg }, HOME, "linux"), path.join(xdg, "omp", "sessions"));
  } finally {
    fs.rmSync(xdg, { recursive: true, force: true });
  }
});

test("sessionsDirForCwd joins the encoded project directory", () => {
  assert.equal(paths.sessionsDirForCwd("/fake/home/work", "/fake/root", HOME, TEMP), "/fake/root/-work");
});

const SESSION_NAME = "2026-10-26T18-29-27-740Z_0192f0a1-1111-7000-8000-abcdefabcdef.jsonl";

test("an omp session file name yields its timestamp and session id", () => {
  const parsed = paths.parseOmpSessionFileName(SESSION_NAME);
  assert.ok(parsed);
  assert.equal(parsed.sessionId, "0192f0a1-1111-7000-8000-abcdefabcdef");
  assert.equal(parsed.timestamp.toISOString(), "2026-10-26T18:29:27.740Z");
});

test("a name that is not an omp session file yields undefined", () => {
  assert.equal(paths.parseOmpSessionFileName("sessions.jsonl"), undefined);
  assert.equal(paths.parseOmpSessionFileName("2026-10-26T18-29-27-740Z_id.txt"), undefined);
});

test("artifacts sit beside the session file without its .jsonl suffix", () => {
  assert.equal(paths.ompSessionArtifactsDir("/root/-work/" + SESSION_NAME), "/root/-work/" + SESSION_NAME.slice(0, -6));
  assert.equal(paths.ompSessionArtifactsDir("/root/-work/x"), "/root/-work/x");
});

test("the omp binary comes from the override, then from PATH", () => {
  assert.equal(paths.resolveOmpBinary({ OMP_WEB_OMP_BINARY: "/custom/omp" }, HOME), "/custom/omp");
  assert.equal(paths.resolveOmpBinary({ OMP_WEB_OMP_BINARY: "  /custom/omp  " }, HOME), "/custom/omp");
  assert.equal(paths.resolveOmpBinary({ OMP_WEB_OMP_BINARY: "~/bin/omp" }, HOME), "/fake/home/bin/omp");
  assert.equal(paths.resolveOmpBinary({ OMP_WEB_OMP_BINARY: "~\\bin\\omp" }, HOME), "/fake/home/bin/omp");
  assert.equal(paths.resolveOmpBinary({ OMP_WEB_OMP_BINARY: "   " }, HOME), "omp");
  assert.equal(paths.resolveOmpBinary({}, HOME), "omp");
});

test("OMP_WEB_OMP_AGENT_DIR resolves to an absolute agent directory", () => {
  assert.equal(paths.ompAgentDirOverride({}), undefined);
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "   " }, HOME), undefined);
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "/custom/agent" }), "/custom/agent");
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "  /custom/agent  " }, HOME), "/custom/agent");
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "~" }, HOME), HOME);
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "~/agent" }, HOME), "/fake/home/agent");
  assert.equal(paths.ompAgentDirOverride({ OMP_WEB_OMP_AGENT_DIR: "~\\agent" }, HOME), "/fake/home/agent");
});

test("PI_CONFIG_DIR trims whitespace and expands leading tilde", () => {
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "   " }, HOME), "/fake/home/.omp");
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: " cfg " }, HOME), "/fake/home/cfg");
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "~" }, HOME), HOME);
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "~/custom-omp" }, HOME), "/fake/home/custom-omp");
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "~\\custom-omp" }, HOME), "/fake/home/custom-omp");
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "  ~/custom-omp  " }, HOME), "/fake/home/custom-omp");
  assert.equal(paths.resolveOmpConfigRoot({ PI_CONFIG_DIR: "~other/omp" }, HOME), "/fake/home/~other/omp");
});

test("PI_CODING_AGENT_DIR and OMP_PROFILE trim whitespace and expand leading tilde", () => {
  assert.equal(paths.resolveOmpAgentDir({ PI_CODING_AGENT_DIR: "   " }, HOME), "/fake/home/.omp/agent");
  assert.equal(paths.resolveOmpAgentDir({ PI_CODING_AGENT_DIR: "  /custom/agent  " }, HOME), "/custom/agent");
  assert.equal(paths.resolveOmpAgentDir({ PI_CODING_AGENT_DIR: "~" }, HOME), HOME);
  assert.equal(paths.resolveOmpAgentDir({ PI_CODING_AGENT_DIR: "~/my-agent" }, HOME), "/fake/home/my-agent");
  assert.equal(paths.resolveOmpAgentDir({ PI_CODING_AGENT_DIR: "~\\my-agent" }, HOME), "/fake/home/my-agent");
  assert.equal(paths.resolveOmpAgentDir({ OMP_PROFILE: "   " }, HOME), "/fake/home/.omp/agent");
});
