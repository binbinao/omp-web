import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ProjectMcpListing, ProjectTrustResponse, ProjectTrustStatus } from "../api-types";
import { errorMessage } from "../errors";
import { isMcpEntryRefusal, validateMcpProject } from "../mcp-entry-request";
import { readProjectMcpServers } from "../mcp-config-read";
import { invalidateModelsCache } from "../models-cache";
import { getProjectTrustStatus, trustProject } from "../project-trust";
import { destroyRpcSessionsForCwd, hasBusyRpcSessionForCwd } from "../rpc-manager";
import { SettingsRefusal, type TrustSettings } from "./types";

async function listProjectMcpServers(
  agentDir: string,
  cwd: string,
  allowedRoots: Set<string>,
): Promise<ProjectMcpListing> {
  try {
    const { file, servers } = await readProjectMcpServers({ agentDir, cwd, allowedRoots });
    return { mcpFile: file, mcpServers: servers };
  } catch (error) {
    return { mcpServers: [], mcpError: errorMessage(error) };
  }
}

export function createPiTrustSettings(): TrustSettings {
  return {
    capabilities: { write: true },
    async read(input) {
      const result = await validateMcpProject(input.cwd);
      if (isMcpEntryRefusal(result)) {
        const { error, reason, ...extra } = result.body;
        throw new SettingsRefusal(error, result.status, reason, extra);
      }
      const agentDir = getAgentDir();
      // Listed whatever the trust store says: the listing does not depend on it,
      // and a dialog left without one would offer Trust with nothing listed.
      const listing = await listProjectMcpServers(agentDir, result.cwd, result.allowedRoots);
      try {
        return { ...getProjectTrustStatus(result.cwd, agentDir), ...listing };
      } catch (error) {
        // trust.json unparsable, or locked by another process (the pi CLI) past the
        // store's short wait; trusting would fail the same way right now.
        throw new SettingsRefusal(errorMessage(error), 500, "trust-unreadable", { ...listing });
      }
    },
    async write(input): Promise<ProjectTrustStatus> {
      const result = await validateMcpProject(input.cwd);
      if (isMcpEntryRefusal(result)) {
        const { error, reason, ...extra } = result.body;
        throw new SettingsRefusal(error, result.status, reason, extra);
      }
      const agentDir = getAgentDir();
      const current = getProjectTrustStatus(result.cwd, agentDir);
      if (!current.requiresTrust) {
        throw new SettingsRefusal("This project has no resources that require trust", 409, "trust-not-required");
      }
      if (hasBusyRpcSessionForCwd(result.cwd)) {
        throw new SettingsRefusal(
          "Wait for the active session to finish before trusting this project",
          409,
          "session-busy",
        );
      }
      const status = trustProject(result.cwd, agentDir);
      invalidateModelsCache();
      await destroyRpcSessionsForCwd(result.cwd);
      return status;
    },
  };
}

export function createOmpTrustSettings(): TrustSettings {
  const refusal = new SettingsRefusal(
    "omp has no project trust; there is nothing to trust",
    409,
    "trust-not-required",
  );
  return {
    capabilities: { write: false },
    async read() {
      return {
        requiresTrust: false,
        trusted: true,
        decision: true,
        inherited: false,
        mcpServers: [],
      } satisfies Omit<ProjectTrustResponse, "capabilities">;
    },
    async write() {
      throw refusal;
    },
  };
}
