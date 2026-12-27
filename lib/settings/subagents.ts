import { existsSync } from "node:fs";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "../file-access";
import {
  MAX_SUBAGENT_MAX_CONCURRENT,
  readSubagentSettings,
  writeBuiltInSubagentsEnabled,
  writeDisabledBuiltInSubagent,
  writeSubagentMaxConcurrent,
} from "../subagent-settings";
import {
  deleteSubagentProfile,
  listSubagentProfileSources,
  saveSubagentProfile,
  type SubagentProfile,
  type SubagentWritableScope,
} from "../subagents";
import {
  deleteOmpAgent,
  listOmpAgents,
  readDisabledOmpAgents,
  saveOmpAgent,
  setOmpAgentDisabled,
} from "../subagents-omp";
import { SettingsRefusal, type SubagentProfileInput, type SubagentsSettings } from "./types";

export interface OmpSubagentsDeps {
  agentDir: string;
  readDisabledAgents?: typeof readDisabledOmpAgents;
  listAgents?: typeof listOmpAgents;
  saveAgent?: typeof saveOmpAgent;
  deleteAgent?: typeof deleteOmpAgent;
  setAgentDisabled?: typeof setOmpAgentDisabled;
}

function validSettingsPayload(input: unknown): { enabled?: unknown; maxConcurrent?: unknown } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  return input as { enabled?: unknown; maxConcurrent?: unknown };
}

function scopeRefusal(message: string): SettingsRefusal {
  return new SettingsRefusal(message, 400);
}

function writableScope(scope: unknown): SubagentWritableScope {
  if (scope !== "global" && scope !== "project") throw scopeRefusal("scope must be global or project");
  return scope;
}

function toggleScope(scope: unknown): SubagentWritableScope | "builtin" {
  if (scope === "builtin") return scope;
  if (scope !== "global" && scope !== "project") {
    throw scopeRefusal("scope must be global, project, or builtin");
  }
  return scope;
}

async function piCwd(cwd: unknown): Promise<string> {
  if (typeof cwd !== "string" || !cwd || !existsSync(cwd)) throw scopeRefusal("Valid cwd required");
  if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) throw new SettingsRefusal("Access denied", 403);
  return cwd;
}

function existingCwd(cwd: unknown): string {
  if (typeof cwd !== "string" || !cwd || !existsSync(cwd)) throw scopeRefusal("Valid cwd required");
  return cwd;
}

export function createPiSubagentsSettings(): SubagentsSettings {
  return {
    capabilities: { settingsWrite: true, profilesWrite: true, projectScope: true },
    async readSettings() {
      const settings = readSubagentSettings();
      return { enabled: settings.builtInEnabled, maxConcurrent: settings.maxConcurrent };
    },
    async writeSettings(input) {
      const body = validSettingsPayload(input);
      if (body.enabled === undefined && body.maxConcurrent === undefined) {
        throw new SettingsRefusal("enabled or maxConcurrent is required", 400);
      }
      if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
        throw new SettingsRefusal("enabled must be a boolean", 400);
      }
      if (body.maxConcurrent !== undefined && (
        typeof body.maxConcurrent !== "number"
        || !Number.isInteger(body.maxConcurrent)
        || body.maxConcurrent < 1
        || body.maxConcurrent > MAX_SUBAGENT_MAX_CONCURRENT
      )) {
        throw new SettingsRefusal(
          `maxConcurrent must be an integer between 1 and ${MAX_SUBAGENT_MAX_CONCURRENT}`,
          400,
        );
      }
      let settings = readSubagentSettings();
      if (body.enabled !== undefined) settings = writeBuiltInSubagentsEnabled(body.enabled);
      if (body.maxConcurrent !== undefined) settings = writeSubagentMaxConcurrent(body.maxConcurrent);
      return { enabled: settings.builtInEnabled, maxConcurrent: settings.maxConcurrent };
    },
    async listProfiles(input) {
      const cwd = await piCwd(input.cwd);
      return { profiles: listSubagentProfileSources(cwd) };
    },
    async saveProfile(input) {
      const cwd = await piCwd(input.cwd);
      const scope = writableScope(input.scope);
      return { profile: saveSubagentProfile(cwd, scope, input.profile) };
    },
    async setProfileDisabled(input) {
      const cwd = await piCwd(input.cwd);
      const scope = toggleScope(input.scope);
      const source = listSubagentProfileSources(cwd).find((profile) =>
        profile.scope === scope && profile.name.toLowerCase() === input.name.toLowerCase()
      );
      if (!source) throw new SettingsRefusal("Agent profile not found", 404);
      if (scope === "builtin") {
        writeDisabledBuiltInSubagent(source.name, !input.enabled);
        return { profile: { ...source, enabled: input.enabled } };
      }
      const profile: SubagentProfileInput = {
        name: source.name,
        displayName: source.displayName,
        description: source.description,
        systemPrompt: source.systemPrompt,
        tools: source.tools,
        ...(source.extensionTools !== undefined ? { extensionTools: [...source.extensionTools] } : {}),
        ...(source.disallowedExtensionTools !== undefined ? { disallowedExtensionTools: [...source.disallowedExtensionTools] } : {}),
        loadSkills: source.loadSkills,
        ...(source.skills !== undefined ? { skills: [...source.skills] } : {}),
        loadExtensions: source.loadExtensions,
        ...(source.extensions !== undefined ? { extensions: [...source.extensions] } : {}),
        codemode: source.codemode,
        mcp: source.mcp,
        promptMode: source.promptMode,
        model: source.model,
        thinking: source.thinking,
        maxTurns: source.maxTurns,
        inheritContext: source.inheritContext,
        runInBackground: source.runInBackground,
        color: source.color,
        isolation: source.isolation,
        persistSession: source.persistSession,
        enabled: source.enabled,
      };
      return { profile: saveSubagentProfile(cwd, scope, { ...profile, enabled: input.enabled }) };
    },
    async deleteProfile(input) {
      const cwd = await piCwd(input.cwd);
      const scope = writableScope(input.scope);
      deleteSubagentProfile(cwd, scope, input.name);
      return { ok: true };
    },
  };
}

export function createOmpSubagentsSettings(deps: OmpSubagentsDeps): SubagentsSettings {
  const agentDir = deps.agentDir;
  const readDisabledAgents = deps.readDisabledAgents ?? readDisabledOmpAgents;
  const listAgents = deps.listAgents ?? listOmpAgents;
  const saveAgent = deps.saveAgent ?? saveOmpAgent;
  const deleteAgent = deps.deleteAgent ?? deleteOmpAgent;
  const setAgentDisabled = deps.setAgentDisabled ?? setOmpAgentDisabled;
  const settingsWriteRefusal = new SettingsRefusal(
    "omp has no built-in subagents switch or max concurrency",
    400,
  );

  return {
    capabilities: { settingsWrite: false, profilesWrite: true, projectScope: true },
    settingsWriteRefusal,
    async readSettings() {
      return { enabled: true, maxConcurrent: 10, runtime: "omp" };
    },
    async writeSettings() {
      throw settingsWriteRefusal;
    },
    async listProfiles(input) {
      const cwd = existingCwd(input.cwd);
      const disabled = await readDisabledAgents();
      return { profiles: listAgents(cwd, agentDir, disabled) };
    },
    async saveProfile(input) {
      const cwd = existingCwd(input.cwd);
      const scope = writableScope(input.scope);
      return { profile: saveAgent(cwd, agentDir, scope, input.profile) };
    },
    async setProfileDisabled(input) {
      const cwd = existingCwd(input.cwd);
      const scope = writableScope(input.scope);
      await setAgentDisabled(input.name, !input.enabled);
      const source = listAgents(cwd, agentDir, new Set()).find((profile) =>
        profile.scope === scope && profile.name === input.name
      );
      if (!source) throw new SettingsRefusal("Agent profile not found", 404);
      return { profile: { ...source, enabled: input.enabled } };
    },
    async deleteProfile(input) {
      const cwd = existingCwd(input.cwd);
      const scope = writableScope(input.scope);
      deleteAgent(cwd, agentDir, scope, input.name);
      return { ok: true };
    },
  };
}

export type { SubagentProfile };
