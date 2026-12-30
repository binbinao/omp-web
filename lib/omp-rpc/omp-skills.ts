import type { SkillInfo, SkillsResponse } from "../api-types";
import { firstOmpError, runOmpCli } from "./cli";

interface OmpSkillEntry {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  source: string;
  hide: boolean;
}

interface OmpSkillListOutput {
  skills?: OmpSkillEntry[];
}

export interface OmpSkillsListing {
  skills: SkillInfo[];
  diagnostics: SkillsResponse["diagnostics"];
}

/** One listed skill as the panel's `SkillInfo`: omp's `hide` is its "off" switch. */
function ompSkillInfo(entry: OmpSkillEntry): SkillInfo {
  const [source, scope] = entry.source.includes(":")
    ? [entry.source.slice(0, entry.source.lastIndexOf(":")), entry.source.slice(entry.source.lastIndexOf(":") + 1)]
    : [entry.source, undefined];
  return {
    name: entry.name,
    description: entry.description,
    filePath: entry.filePath,
    baseDir: entry.baseDir,
    // omp's own model-invocation switch: a skill with `hide: true` is kept out
    // of the system prompt (render-system confirmed) but stays in `skill list`.
    disableModelInvocation: entry.hide === true,
    sourceInfo: {
      source: source || undefined,
      scope: scope === "project" || scope === "user" ? scope : undefined,
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The Skills panel's data under the omp runtime: `omp skill list --json`,
 * omp's own discovery (its agent dir, `.agents/skills`, Claude plugins, pi's
 * dirs and custom directories, per its config), mapped to the panel's shape.
 */
export async function readOmpSkills(
  cwd?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OmpSkillsListing> {
  const listed = await runOmpCli(["skill", "list", "--json"], env, 120_000, cwd);
  const output = safeJson(listed.stdout) as OmpSkillListOutput | undefined;
  const diagnostics: SkillsResponse["diagnostics"] = [];
  if (listed.code !== 0 || !output || !Array.isArray(output.skills)) {
    diagnostics.push({ type: "error", message: `omp skill list failed: ${firstOmpError(listed)}` });
    return { skills: [], diagnostics };
  }
  return { skills: output.skills.map(ompSkillInfo), diagnostics };
}

/** The listed file paths: the allow-list every omp skills route writes or reads through. */
export async function listedOmpSkillPaths(
  cwd?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Map<string, SkillInfo>> {
  const { skills } = await readOmpSkills(cwd, env);
  return new Map(skills.map((skill) => [skill.filePath, skill]));
}

/**
 * `omp skill install` for a registry spec (or directory), global or project
 * scope (`-g` selects the user-global skills.json; project scope installs for
 * `cwd`). Returns an omp CLI result; the route words failures.
 */
export async function installOmpSkill(
  spec: string,
  globalScope: boolean,
  cwd: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; error: string }> {
  const args = ["skill", "install", spec, ...(globalScope ? ["-g"] : [])];
  const result = await runOmpCli(args, env, 300_000, globalScope ? undefined : cwd);
  return { code: result.code, error: result.code === 0 ? "" : firstOmpError(result) };
}

/** `omp skill update` for one registry install; the route words failures. */
export async function updateOmpSkill(
  spec: string,
  globalScope: boolean,
  cwd: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; error: string }> {
  const args = ["skill", "update", spec, ...(globalScope ? ["-g"] : [])];
  const result = await runOmpCli(args, env, 300_000, globalScope ? undefined : cwd);
  return { code: result.code, error: result.code === 0 ? "" : firstOmpError(result) };
}
