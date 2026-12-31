import { existsSync } from "node:fs";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "../file-access";
import type { SubagentProfile, SubagentWritableScope } from "../subagents";
import {
  deleteOmpAgent,
  listOmpAgents,
  readDisabledOmpAgents,
  saveOmpAgent,
  setOmpAgentDisabled,
} from "../subagents-omp";
import { SettingsRefusal, type SubagentsSettings } from "./types";

export interface OmpSubagentsDeps {
  agentDir: string;
  readDisabledAgents?: typeof readDisabledOmpAgents;
  listAgents?: typeof listOmpAgents;
  saveAgent?: typeof saveOmpAgent;
  deleteAgent?: typeof deleteOmpAgent;
  setAgentDisabled?: typeof setOmpAgentDisabled;
}

function scopeRefusal(message: string): SettingsRefusal {
  return new SettingsRefusal(message, 400);
}

function writableScope(scope: unknown): SubagentWritableScope {
  if (scope !== "global" && scope !== "project") throw scopeRefusal("scope must be global or project");
  return scope;
}

async function allowedCwd(cwd: unknown): Promise<string> {
  if (typeof cwd !== "string" || !cwd || !existsSync(cwd)) throw scopeRefusal("Valid cwd required");
  if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) throw new SettingsRefusal("Access denied", 403);
  return cwd;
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
      const cwd = await allowedCwd(input.cwd);
      const disabled = await readDisabledAgents();
      return { profiles: listAgents(cwd, agentDir, disabled) };
    },
    async saveProfile(input) {
      const cwd = await allowedCwd(input.cwd);
      const scope = writableScope(input.scope);
      const disabled = await readDisabledAgents();
      return { profile: saveAgent(cwd, agentDir, scope, input.profile, disabled) };
    },
    async setProfileDisabled(input) {
      const cwd = await allowedCwd(input.cwd);
      const scope = writableScope(input.scope);
      const source = listAgents(cwd, agentDir, new Set()).find((profile) =>
        profile.scope === scope && profile.name === input.name
      );
      if (!source) throw new SettingsRefusal("Agent profile not found", 404);
      await setAgentDisabled(input.name, !input.enabled);
      return { profile: { ...source, enabled: input.enabled } };
    },
    async deleteProfile(input) {
      const cwd = await allowedCwd(input.cwd);
      const scope = writableScope(input.scope);
      deleteAgent(cwd, agentDir, scope, input.name);
      return { ok: true };
    },
  };
}

export type { SubagentProfile };
