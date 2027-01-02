import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load as parseYaml } from "js-yaml";

const repo = fileURLToPath(new URL("..", import.meta.url));
const releaseWorkflowPath = join(repo, ".github/workflows/release.yml");

test("package.json exposes @binbinao/omp-web bin and publish files", () => {
  const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  assert.equal(pkg.name, "@binbinao/omp-web");
  assert.equal(pkg.bin?.["omp-web"], "bin/omp-web.js");
  for (const entry of ["bin", ".next", "public", "next.config.ts", "package.json"]) {
    assert.ok(pkg.files?.includes(entry), `package.json files should include ${entry}`);
  }
});

test("npm pack --dry-run --json succeeds and includes core package files", () => {
  const stdout = execFileSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: repo,
    encoding: "utf8",
  });
  const parsed = JSON.parse(stdout);
  const packInfo = Array.isArray(parsed)
    ? parsed[0]
    : (parsed["@binbinao/omp-web"] ?? Object.values(parsed)[0]);

  assert.equal(packInfo.name, "@binbinao/omp-web");
  assert.ok(packInfo.filename.endsWith(".tgz"));
  const paths = new Set(packInfo.files.map((f) => f.path));
  assert.ok(paths.has("bin/omp-web.js"), "tarball must include bin/omp-web.js");
  assert.ok(paths.has("next.config.ts"), "tarball must include next.config.ts");
  assert.ok(paths.has("package.json"), "tarball must include package.json");
  assert.ok(
    packInfo.files.some((f) => f.path.startsWith("public/")),
    "tarball must include public/ assets",
  );
});

test("release workflow exists and defines v* tag trigger, npm pack/publish, desktop builds, and GitHub Release upload", () => {
  assert.equal(existsSync(releaseWorkflowPath), true, ".github/workflows/release.yml must exist");
  const raw = readFileSync(releaseWorkflowPath, "utf8");
  const workflow = parseYaml(raw);

  assert.ok(workflow && typeof workflow === "object", "release.yml must parse as YAML object");
  assert.ok(workflow.on?.push?.tags?.includes("v*"), "must trigger on push tags v*");
  assert.ok("workflow_dispatch" in (workflow.on ?? {}), "must support workflow_dispatch");

  const jobs = Object.values(workflow.jobs ?? {});
  assert.ok(jobs.length >= 3, "must have pack, desktop build, and release jobs");

  const allSteps = jobs.flatMap((job) => job.steps ?? []);
  const allRuns = allSteps.map((s) => s.run ?? "").join("\n");
  const allUses = allSteps.map((s) => s.uses ?? "").join("\n");

  for (const cmd of ["npm ci", "npm test", "npm run build", "npm pack"]) {
    assert.ok(allRuns.includes(cmd), `workflow must run ${cmd}`);
  }

  assert.ok(allUses.includes("actions/checkout"), "must use actions/checkout");
  assert.ok(allUses.includes("actions/setup-node"), "must use actions/setup-node");
  assert.ok(allUses.includes("actions/upload-artifact"), "must use actions/upload-artifact");
  assert.ok(allUses.includes("actions/download-artifact"), "must use actions/download-artifact");

  // Conditional npm publish when NPM_TOKEN is configured
  const publishStep = allSteps.find((s) => (s.run ?? "").includes("npm publish"));
  assert.ok(publishStep, "must have an npm publish step");
  assert.ok(
    String(publishStep.if ?? "").includes("refs/tags/v")
      && (publishStep.env?.NPM_TOKEN ?? "").includes("secrets.NPM_TOKEN")
      && String(publishStep.run ?? "").includes("NPM_TOKEN"),
    "npm publish must be gated on tag refs and NPM_TOKEN",
  );

  // Desktop builds using OMP_WEB_TARBALL
  assert.ok(raw.includes("OMP_WEB_TARBALL"), "desktop builds must pass OMP_WEB_TARBALL");
  assert.ok(raw.includes("packaging/macos/build-app.sh"), "must invoke macOS build script");
  assert.ok(raw.includes("packaging/windows/build-app.sh"), "must invoke Windows build script");

  const macosJob = jobs.find((j) =>
    String(j["runs-on"] ?? "").includes("macos")
    && (j.steps ?? []).some((s) => (s.run ?? "").includes("packaging/macos/build-app.sh")),
  );
  assert.ok(macosJob, "must have a macOS build job");
  const macosArches = macosJob.strategy?.matrix?.arch ?? [];
  assert.ok(macosArches.includes("arm64"), "macOS matrix must include arm64");
  assert.ok(macosArches.includes("x64"), "macOS matrix must include x64");

  const windowsJob = jobs.find((j) =>
    String(j["runs-on"] ?? "").includes("windows")
    && (j.steps ?? []).some((s) => (s.run ?? "").includes("packaging/windows/build-app.sh")),
  );
  assert.ok(windowsJob, "must have a Windows build job");
  assert.ok(
    raw.includes("Omp-Web-macos-${{ matrix.arch }}.zip")
      || (raw.includes("Omp-Web-macos-arm64.zip") && raw.includes("Omp-Web-macos-x64.zip")),
    "must produce/upload Omp-Web-macos-arm64.zip and Omp-Web-macos-x64.zip",
  );
  assert.ok(
    raw.includes("Omp-Web-windows-x64.zip") || raw.includes("Omp-Web-windows-${{ matrix.arch }}.zip"),
    "must produce/upload Omp-Web-windows-x64.zip",
  );

  // GitHub Release creation / upload using github.ref_name
  assert.ok(raw.includes("github.ref_name"), "must use github.ref_name for release tag");
  assert.ok(
    allUses.includes("softprops/action-gh-release") || allRuns.includes("gh release"),
    "must upload release assets via softprops/action-gh-release or gh release",
  );
});
