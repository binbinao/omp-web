import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (rel) => readFileSync(join(repo, rel), "utf8");

const LEGACY_PATTERNS = [
  /\bPi Web\b/,
  /\bPiWeb\b/,
  /Pi-Web-/,
  /agegr\/pi-web/,
  /io\.github\.agegr\.pi-web/,
];

function assertNoLegacyBranding(rel) {
  const content = read(rel);
  for (const pattern of LEGACY_PATTERNS) {
    assert.equal(pattern.test(content), false, `${rel} still matches legacy pattern ${pattern}`);
  }
  return content;
}

test("macOS build script uses Omp Web branding and binbinao/omp-web", () => {
  const script = assertNoLegacyBranding("packaging/macos/build-app.sh");
  assert.match(script, /app="\$out\/Omp Web\.app"/);
  assert.match(script, /spec="@binbinao\/omp-web@\$version"/);
  assert.match(script, /Contents\/MacOS\/OmpWeb/);
  assert.match(script, /<key>CFBundleName<\/key><string>Omp Web<\/string>/);
  assert.match(script, /<key>CFBundleDisplayName<\/key><string>Omp Web<\/string>/);
  assert.match(script, /<key>CFBundleIdentifier<\/key><string>io\.github\.binbinao\.omp-web<\/string>/);
  assert.match(script, /<key>CFBundleExecutable<\/key><string>OmpWeb<\/string>/);
  assert.match(script, /zip="\$out\/Omp-Web-macos-\$arch\.zip"/);
  assert.match(script, /\$work\/unzipped\/Omp Web\.app/);
});

test("macOS Swift launcher and updater use Omp Web branding and binbinao/omp-web", () => {
  const main = assertNoLegacyBranding("packaging/macos/launcher/main.swift");
  assert.match(main, /let appName = "Omp Web"/);
  assert.match(main, /https:\/\/github\.com\/binbinao\/omp-web\/releases/);
  assert.match(main, /app\/node_modules\/@binbinao\/omp-web\/bin\/omp-web\.js/);
  assert.match(main, /Contents\/MacOS\/OmpWeb/);

  const updater = assertNoLegacyBranding("packaging/macos/launcher/updater.swift");
  assert.match(updater, /https:\/\/api\.github\.com\/repos\/binbinao\/omp-web\/releases\/latest/);
  assert.match(updater, /Omp-Web-macos-\\\(appArch\)\.zip/);
});

test("Windows build script uses Omp Web branding and binbinao/omp-web", () => {
  const script = assertNoLegacyBranding("packaging/windows/build-app.sh");
  assert.match(script, /root="\$stage\/Omp Web"/);
  assert.match(script, /spec="@binbinao\/omp-web@\$version"/);
  assert.match(script, /launcher\/OmpWeb\.csproj/);
  assert.match(script, /\$work\/launcher\/Omp Web\.exe/);
  assert.match(script, /zip="\$out\/Omp-Web-windows-\$arch\.zip"/);
});

test("Windows C# launcher and updater use Omp Web branding and binbinao/omp-web", () => {
  assert.equal(existsSync(join(repo, "packaging/windows/launcher/PiWeb.csproj")), false, "PiWeb.csproj should be renamed to OmpWeb.csproj");
  const csproj = assertNoLegacyBranding("packaging/windows/launcher/OmpWeb.csproj");
  assert.match(csproj, /<AssemblyName>Omp Web<\/AssemblyName>/);
  assert.match(csproj, /<RootNamespace>OmpWeb<\/RootNamespace>/);
  assert.match(csproj, /<Product>Omp Web<\/Product>/);
  assert.match(csproj, /<Company>Omp Web<\/Company>/);

  const manifest = assertNoLegacyBranding("packaging/windows/launcher/app.manifest");
  assert.match(manifest, /name="OmpWeb\.app"/);

  const program = assertNoLegacyBranding("packaging/windows/launcher/Program.cs");
  assert.match(program, /namespace OmpWeb/);
  assert.match(program, /AppName = "Omp Web"/);
  assert.match(program, /https:\/\/github\.com\/binbinao\/omp-web\/releases/);
  assert.match(program, /Local\\io\.github\.binbinao\.omp-web/);
  assert.match(program, /"@binbinao", "omp-web"/);

  const support = assertNoLegacyBranding("packaging/windows/launcher/Support.cs");
  assert.match(support, /namespace OmpWeb/);
  assert.match(support, /@"Software\\Omp Web"/);
  assert.match(support, /io\.github\.binbinao\.omp-web remote access/);
  assert.match(support, /https:\/\/api\.github\.com\/repos\/binbinao\/omp-web\/releases\/latest/);
  assert.match(support, /"Omp-Web\/"/);
  assert.match(support, /"Omp-Web-windows-"/);
});

test("CLI and web updaters point to binbinao/omp-web without Pi Web branding", () => {
  const cliUpdater = assertNoLegacyBranding("bin/omp-web-update.js");
  assert.match(cliUpdater, /@binbinao\/omp-web/);
  assert.match(cliUpdater, /omp-web/);

  const appUpdate = assertNoLegacyBranding("lib/app-update.ts");
  assert.match(appUpdate, /https:\/\/github\.com\/binbinao\/omp-web\/releases\/tag\/v/);
});
