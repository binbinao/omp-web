import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { stripAnsi } from "../ansi";
import { errorCode, errorMessage } from "../errors";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "../file-access";
import { runNpx } from "../npx";
import {
  installOmpSkill,
  listedOmpSkillPaths,
  readOmpSkills,
  updateOmpSkill,
} from "../omp-rpc/omp-skills";
import { isExistingPathWithinRoots } from "../path-security";
import { getProjectTrustStatus } from "../project-trust";
import { readRegularFileText } from "../regular-file";
import { setDisableModelInvocation, setFrontmatterFlag } from "../skill-frontmatter";
import { buildSkillUpdateArgs, checkSkillUpdates } from "../skill-updates";
import { loadSkillsWithInstallInfo } from "../skills-service";
import type { SkillContentResponse, SkillInfo, SkillToggleResult } from "../api-types";
import { SettingsRefusal, type SkillsSettings } from "./types";

export interface OmpSkillsDeps {
  readSkills?: typeof readOmpSkills;
  listedPaths?: typeof listedOmpSkillPaths;
  installSkill?: typeof installOmpSkill;
  updateSkill?: typeof updateOmpSkill;
}

/** Skill instructions should stay small enough to inspect without a large API response. */
const SKILL_CONTENT_MAX_BYTES = 1024 * 1024;
const MARKDOWN_FILE = /\.(md|markdown)$/i;

type ToggleRefusal = Omit<SkillToggleResult, "filePath"> & { status: number; error: string };

const READ_ONLY_CODES: Record<string, true> = { EACCES: true, EPERM: true, EROFS: true };

async function assertCwd(cwd: string | undefined): Promise<string> {
  if (!cwd) throw new SettingsRefusal("cwd required", 400);
  if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) {
    throw new SettingsRefusal("Access denied", 403);
  }
  return cwd;
}

function readSkillDocument(skill: SkillInfo, document: string | null): SkillContentResponse {
  let target = skill.filePath;
  if (document !== null) {
    if (path.isAbsolute(document) || /[\\:\0]/.test(document) || document.split("/").includes("..")) {
      throw new SettingsRefusal("Document path must stay inside the skill folder", 400);
    }
    if (!MARKDOWN_FILE.test(document)) throw new SettingsRefusal("Only Markdown documents can be opened", 415);
    target = path.join(skill.baseDir, document);
    if (!existsSync(target)) throw new SettingsRefusal("Skill document not found", 404);
    if (!isExistingPathWithinRoots(target, new Set([skill.baseDir]))) {
      throw new SettingsRefusal("Document is outside the skill folder", 403);
    }
    if (!MARKDOWN_FILE.test(realpathSync(target))) throw new SettingsRefusal("Only Markdown documents can be opened", 415);
    const stats = statSync(target);
    if (!stats.isFile()) throw new SettingsRefusal("Skill document is not a regular file", 400);
    if (stats.size > SKILL_CONTENT_MAX_BYTES) throw new SettingsRefusal("Skill document is larger than 1 MiB", 413);
  }
  const content = readRegularFileText(target, SKILL_CONTENT_MAX_BYTES);
  if (content === undefined) throw new SettingsRefusal("Skill file not found", 404);
  return { content };
}

/** The omp half of a toggle: `hide` is omp's model-invocation switch. */
async function toggleOmpSkillFile(
  filePath: string,
  disableModelInvocation: boolean,
  listed: Map<string, SkillInfo>,
): Promise<ToggleRefusal | null> {
  if (!listed.has(filePath) || !existsSync(filePath)) {
    return { status: 404, error: "Skill not found" };
  }
  const content = readFileSync(filePath, "utf8");
  const updated = setFrontmatterFlag(content, "hide", disableModelInvocation);
  if (updated === content) return null;
  try {
    writeFileSync(filePath, updated, "utf8");
  } catch (e) {
    const code = e instanceof Error && READ_ONLY_CODES[(e as NodeJS.ErrnoException).code ?? ""]
      ? (e as NodeJS.ErrnoException).code
      : undefined;
    return {
      status: 409,
      error: "Skill file is read-only",
      ...(code ? { code: code as "read_only" } : {}),
    };
  }
  return null;
}

/** Edits one loaded skill's file, or returns the status and message that refused it. */
function toggleSkillFile(
  filePath: string,
  disableModelInvocation: boolean,
  skills: SkillInfo[],
): ToggleRefusal | null {
  // The resource loader is the allow-list, as for /api/skills/content: only a
  // file it loads as a skill for this cwd, whatever folder a link puts it in,
  // a link to the skill's folder or to its file alike: the write lands on the
  // file pi read the skill from. Such a file always opens with a frontmatter
  // block carrying a description, and the edit rewrites one key of that block.
  if (!skills.some((item) => item.filePath === filePath) || !existsSync(filePath)) {
    return { status: 404, error: "Skill not found" };
  }
  const content = readFileSync(filePath, "utf8");
  const updated = setDisableModelInvocation(content, disableModelInvocation);
  // A skill already in the requested state keeps its file and mtime.
  if (updated === content) return null;
  try {
    writeFileSync(filePath, updated, "utf8");
  } catch (e) {
    const code = errorCode(e);
    if (code && READ_ONLY_CODES[code]) return { status: 409, error: "Skill file is read-only", code: "read_only" };
    throw e;
  }
  return null;
}

function toggleRefusal(refused: ToggleRefusal): SettingsRefusal {
  const { status, error, ...extra } = refused;
  return new SettingsRefusal(error, status, undefined, Object.keys(extra).length > 0 ? extra : undefined);
}

async function toggleMany(
  filePaths: string[],
  disableModelInvocation: boolean,
  toggle: (filePath: string) => ToggleRefusal | null | Promise<ToggleRefusal | null>,
): Promise<{ results: SkillToggleResult[] }> {
  const results: SkillToggleResult[] = [];
  for (const target of new Set(filePaths)) {
    try {
      const refused = await toggle(target);
      if (!refused) results.push({ filePath: target });
      else if (refused.code) results.push({ filePath: target, error: refused.error, code: refused.code });
      else results.push({ filePath: target, error: refused.error });
    } catch (e) {
      results.push({ filePath: target, error: errorMessage(e) });
    }
  }
  return { results };
}

export function createPiSkillsSettings(): SkillsSettings {
  return {
    capabilities: { write: true, install: true, update: true, projectScope: true },
    async list(input) {
      const cwd = await assertCwd(input.cwd);
      return loadSkillsWithInstallInfo(cwd);
    },
    async content(input) {
      const cwd = await assertCwd(input.cwd);
      const { skills } = await loadSkillsWithInstallInfo(cwd);
      const skill = skills.find((item) => item.filePath === input.filePath);
      if (!skill) throw new SettingsRefusal("Skill not found", 404);
      return readSkillDocument(skill, input.document);
    },
    async setModelInvocation(input) {
      if (input.filePaths !== undefined) {
        const cwd = await assertCwd(input.cwd);
        const { skills } = await loadSkillsWithInstallInfo(cwd);
        return toggleMany(input.filePaths, input.disableModelInvocation, (target) =>
          toggleSkillFile(target, input.disableModelInvocation, skills));
      }
      const cwd = await assertCwd(input.cwd);
      const { skills } = await loadSkillsWithInstallInfo(cwd);
      const refused = toggleSkillFile(input.filePath ?? "", input.disableModelInvocation, skills);
      if (refused) throw toggleRefusal(refused);
      return { success: true };
    },
    async install(input) {
      const pkg = input.package.trim();
      const isGlobal = input.scope !== "project";
      const cwd = input.cwd;
      if (!isGlobal) {
        if (!cwd) throw new SettingsRefusal("cwd required for project install", 400);
        if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) {
          throw new SettingsRefusal("Access denied", 403);
        }
        if (!getProjectTrustStatus(cwd, getAgentDir()).trusted) {
          throw new SettingsRefusal("Project resources must be trusted before installing project skills", 403);
        }
      }
      const args = ["skills", "add", pkg, "-y", "--agent", "pi"];
      if (isGlobal) args.push("-g");
      console.log(`[skills/install] running: npx ${args.join(" ")}`);
      const { stdout, stderr } = await runNpx(args, {
        timeout: 60000,
        cwd: !isGlobal && cwd ? cwd : undefined,
      });
      const output = stripAnsi(stdout + stderr);
      const success = /Installation complete|Installed \d+ skill/.test(output);
      if (!success) throw new SettingsRefusal(output.slice(-300) || "Install failed", 500);
      return { success: true, output };
    },
    async update(input) {
      const { cwd, package: pkg, scope } = input;
      if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) {
        throw new SettingsRefusal("Access denied", 403);
      }
      const { skills } = await loadSkillsWithInstallInfo(cwd);
      const skill = skills.find((item) => item.install?.package === pkg && item.install.scope === scope);
      if (!skill?.install) throw new SettingsRefusal("Installed skill not found", 404);
      if (!skill.install.canCheckForUpdates) {
        throw new SettingsRefusal("This skill cannot be updated automatically", 400);
      }
      const { stdout, stderr } = await runNpx(buildSkillUpdateArgs(skill.install), {
        timeout: 60_000,
        cwd: scope === "project" ? cwd : undefined,
      });
      const refreshed = await loadSkillsWithInstallInfo(cwd);
      const updatedSkill = refreshed.skills.find(
        (item) => item.install?.package === pkg && item.install.scope === scope,
      );
      return { success: true, skill: updatedSkill, output: `${stdout}${stderr}`.slice(-500) };
    },
    async checkUpdates(input) {
      const cwd = await assertCwd(input.cwd);
      const { skills } = await loadSkillsWithInstallInfo(cwd);
      const installs = skills
        .map((skill) => skill.install)
        .filter((install): install is NonNullable<typeof install> => Boolean(install))
        .filter((install) => !input.package || (install.package === input.package && install.scope === input.scope));
      if (input.package && installs.length === 0) {
        throw new SettingsRefusal("Installed skill not found", 404);
      }
      const updates = await checkSkillUpdates(installs, {
        githubToken: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
      });
      return { updates };
    },
  };
}

export function createOmpSkillsSettings(deps: OmpSkillsDeps = {}): SkillsSettings {
  const readSkills = deps.readSkills ?? readOmpSkills;
  const listedPaths = deps.listedPaths ?? listedOmpSkillPaths;
  const installSkill = deps.installSkill ?? installOmpSkill;
  const updateSkill = deps.updateSkill ?? updateOmpSkill;
  return {
    capabilities: { write: true, install: true, update: true, projectScope: true },
    async list(input) {
      const cwd = await assertCwd(input.cwd);
      const { skills, diagnostics } = await readSkills(cwd);
      return { skills, diagnostics, projectResourcesLoaded: true, runtime: "omp" };
    },
    async content(input) {
      const cwd = await assertCwd(input.cwd);
      const listed = await listedPaths(cwd);
      const skill = listed.get(input.filePath);
      if (!skill) throw new SettingsRefusal("Skill not found", 404);
      return readSkillDocument(skill, input.document);
    },
    async setModelInvocation(input) {
      const cwd = await assertCwd(input.cwd);
      const listed = await listedPaths(cwd);
      if (input.filePaths !== undefined) {
        return toggleMany(input.filePaths, input.disableModelInvocation, (target) =>
          toggleOmpSkillFile(target, input.disableModelInvocation, listed));
      }
      const refused = await toggleOmpSkillFile(input.filePath ?? "", input.disableModelInvocation, listed);
      if (refused) throw toggleRefusal(refused);
      return { success: true };
    },
    async install(input) {
      const isGlobal = input.scope === "global";
      const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : undefined;
      if (!isGlobal) {
        await assertCwd(cwd);
      } else if (cwd && !isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) {
        throw new SettingsRefusal("Access denied", 403);
      }
      const { code, error } = await installSkill(
        input.package.trim(),
        isGlobal,
        cwd,
      );
      if (code !== 0) throw new SettingsRefusal(error || "Install failed", 400);
      return { success: true, output: "" };
    },
    async update(input) {
      const cwd = await assertCwd(input.cwd);
      const { code, error } = await updateSkill(input.package, input.scope === "global", cwd);
      if (code !== 0) throw new SettingsRefusal(error || "Update failed", 400);
      return { success: true, output: "" };
    },
    async checkUpdates(input) {
      await assertCwd(input.cwd);
      return { updates: [] };
    },
  };
}
