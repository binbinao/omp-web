import type { ProjectTrustResponse } from "../api-types";
import { SettingsRefusal, type TrustSettings } from "./types";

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
