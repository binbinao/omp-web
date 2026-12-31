import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { errorMessage } from "../errors";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "../file-access";
import {
  installOmpSkill,
  listedOmpSkillPaths,
  readOmpSkills,
  updateOmpSkill,
} from "../omp-rpc/omp-skills";
import { isExistingPathWithinRoots } from "../path-security";
import { readRegularFileText } from "../regular-file";
import { setFrontmatterFlag } from "../skill-frontmatter";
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
