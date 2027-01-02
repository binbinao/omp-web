import type { AppUpdateResponse } from "./api-types";

export const APP_UPDATE_RELEASES_URL = "https://api.github.com/repos/binbinao/omp-web/releases/latest";
const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
const STABLE_VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

function parseStableVersion(version: string): [number, number, number] | null {
  const match = STABLE_VERSION_PATTERN.exec(version);
  if (!match) return null;

  const parts = match.slice(1).map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) return null;
  return parts as [number, number, number];
}

export function parseReleaseTagVersion(tagName: unknown): string | null {
  if (typeof tagName !== "string") return null;
  const version = tagName.startsWith("v") ? tagName.slice(1) : tagName;
  return parseStableVersion(version) ? version : null;
}

export function isNewerStableVersion(candidate: string, current: string): boolean {
  const candidateParts = parseStableVersion(candidate);
  const currentParts = parseStableVersion(current);
  if (!candidateParts || !currentParts) return false;

  for (let index = 0; index < candidateParts.length; index += 1) {
    if (candidateParts[index] !== currentParts[index]) {
      return candidateParts[index] > currentParts[index];
    }
  }
  return false;
}

export function getOmpWebReleaseUrl(version: string): string | null {
  if (!parseStableVersion(version)) return null;
  return `https://github.com/binbinao/omp-web/releases/tag/v${version}`;
}

export interface FetchLatestAppUpdateOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function fetchLatestAppUpdate(
  currentVersion: string,
  options: FetchLatestAppUpdateOptions = {},
): Promise<AppUpdateResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const response = await fetchImpl(APP_UPDATE_RELEASES_URL, {
    cache: "no-store",
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "omp-web",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`GitHub Releases returned HTTP ${response.status}`);

  const body = await response.json() as { tag_name?: unknown } | null;
  const latestVersion = parseReleaseTagVersion(body?.tag_name);
  const releaseUrl = latestVersion ? getOmpWebReleaseUrl(latestVersion) : null;
  if (!latestVersion || !releaseUrl) throw new Error("GitHub Releases returned an invalid tag_name");

  return {
    currentVersion,
    latestVersion,
    updateAvailable: isNewerStableVersion(latestVersion, currentVersion),
    releaseUrl,
  };
}
