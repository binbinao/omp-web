import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SubagentProfile } from "./subagents";
import { firstOmpError, runOmpCli } from "./omp-rpc/cli";

/** Frontmatter keys this panel writes; other keys round-trip untouched. */
const MANAGED_KEYS: Record<string, true> = { name: true, description: true, tools: true };

interface ParsedOmpAgent {
  frontmatter: Record<string, string>;
  /** Managed keys first (file order kept otherwise), so a save preserves the rest. */
  unknownKeys: string[];
  body: string;
}

/** Splits a `---\n…\n---` frontmatter block from the prompt body; undefined when there is none. */
export function parseOmpAgentFile(text: string): ParsedOmpAgent | undefined {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return undefined;
  const frontmatter: Record<string, string> = {};
  const unknownKeys: string[] = [];
  for (const line of match[1].split(/\r?\n/)) {
    const key = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!key) continue;
    frontmatter[key[1]] = key[2];
    if (MANAGED_KEYS[key[1]] !== true) unknownKeys.push(key[1]);
  }
  if (frontmatter.name === undefined) return undefined;
  return { frontmatter, unknownKeys, body: match[2] };
}

/** A flow list `[WebFetch, WebSearch]` as the bundled agents write it. */
export function parseOmpAgentTools(value: string | undefined): string[] {
  if (!value) return [];
  const inner = value.trim().replace(/^\[/, "").replace(/\]$/, "").trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function toProfile(
  parsed: ParsedOmpAgent,
  scope: "global" | "project",
  filePath: string,
  disabled: ReadonlySet<string>,
): SubagentProfile {
  const name = parsed.frontmatter.name;
  return {
    name,
    displayName: name,
    description: parsed.frontmatter.description ?? "",
    systemPrompt: parsed.body,
    tools: parseOmpAgentTools(parsed.frontmatter.tools),
    loadSkills: false,
    loadExtensions: false,
    inheritContext: false,
    runInBackground: false,
    promptMode: "replace",
    enabled: !disabled.has(name),
    scope,
    filePath,
  };
}

export function ompAgentDirs(cwd: string, agentDir: string): { dir: string; scope: "global" | "project" }[] {
  return [
    { dir: join(agentDir, "agents"), scope: "global" },
    { dir: join(cwd, ".omp", "agents"), scope: "project" },
  ];
}

/**
 * The Sub-agents panel's list under the omp runtime: omp's task agents, the
 * `.md` files in `<agentDir>/agents` (user) and `<cwd>/.omp/agents` (project),
 * with the names in `task.disabledAgents` switched off.
 */
export function listOmpAgents(cwd: string, agentDir: string, disabled: ReadonlySet<string>): SubagentProfile[] {
  const profiles: SubagentProfile[] = [];
  for (const { dir, scope } of ompAgentDirs(cwd, agentDir)) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith(".md")) continue;
      const path = join(dir, entry);
      const parsed = parseOmpAgentFile(readFileSync(path, "utf8"));
      if (!parsed) continue;
      profiles.push(toProfile(parsed, scope, path, disabled));
    }
  }
  return profiles;
}

/**
 * Writes one task agent file: managed frontmatter (name, description, tools),
 * then the file's other keys, then the prompt body. The name is the file name,
 * so it must stay a single path segment.
 */
function validOmpAgentName(raw: string): string {
  const name = raw.trim();
  if (!name || /[/\\]/.test(name) || name === "." || name === "..") throw new Error("Invalid agent name");
  return name;
}

export function saveOmpAgent(
  cwd: string,
  agentDir: string,
  scope: "global" | "project",
  profile: Omit<SubagentProfile, "scope" | "filePath">,
  disabled?: ReadonlySet<string>,
): SubagentProfile {
  const name = validOmpAgentName(profile.name);
  const dir = ompAgentDirs(cwd, agentDir).find((item) => item.scope === scope)!.dir;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.md`);
  const existing = existsSync(path) ? parseOmpAgentFile(readFileSync(path, "utf8")) : undefined;
  const frontmatter = [`name: ${name}`, `description: ${profile.description ?? ""}`];
  if ((profile.tools ?? []).length > 0) frontmatter.push(`tools: [${profile.tools!.join(", ")}]`);
  for (const key of existing?.unknownKeys ?? []) frontmatter.push(`${key}: ${existing!.frontmatter[key]}`);
  writeFileSync(path, `---\n${frontmatter.join("\n")}\n---\n\n${profile.systemPrompt.trim()}\n`);
  const written = parseOmpAgentFile(readFileSync(path, "utf8"))!;
  const effectiveDisabled = disabled ?? (profile.enabled === false ? new Set([name]) : new Set());
  return toProfile(written, scope, path, effectiveDisabled);
}

export function deleteOmpAgent(cwd: string, agentDir: string, scope: "global" | "project", name: string): void {
  const validName = validOmpAgentName(name);
  const dir = ompAgentDirs(cwd, agentDir).find((item) => item.scope === scope)!.dir;
  rmSync(join(dir, `${validName}.md`), { force: true });
}

/** The names in omp's `task.disabledAgents`, read through the CLI so its storage rules hold. */
export async function readDisabledOmpAgents(env: NodeJS.ProcessEnv = process.env): Promise<Set<string>> {
  const result = await runOmpCli(["config", "get", "task.disabledAgents", "--json"], env);
  if (result.code !== 0) return new Set();
  let parsed: { value?: unknown } | undefined;
  try {
    parsed = JSON.parse(result.stdout) as { value?: unknown } | undefined;
  } catch {
    return new Set();
  }
  const value = parsed?.value;
  return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
}

/** Adds or removes one name in `task.disabledAgents`; omp reloads it per session start. */
export async function setOmpAgentDisabled(name: string, disabled: boolean, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const current = await readDisabledOmpAgents(env);
  const next = new Set(current);
  if (disabled) next.add(name);
  else next.delete(name);
  const result = await runOmpCli(["config", "set", "task.disabledAgents", JSON.stringify([...next])], env);
  if (result.code !== 0) throw new Error(firstOmpError(result));
}
