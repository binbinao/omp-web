import type { McpExposure, McpServerConfig } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./is-record";

// omp-native MCP configuration rules (verified against can1357/oh-my-pi).
// Pure module with no Node imports so both server routes and browser previews
// share the exact same server-name, transport, validation, and toggle logic.

/** Project directory name omp reads for project-level MCP configuration. */
export const OMP_CONFIG_DIR_NAME = ".omp";

/** Maximum length omp accepts for an MCP server name. */
export const OMP_SERVER_NAME_MAX_LENGTH = 100;

/**
 * omp's `validateServerName` rule: non-empty, up to 100 characters,
 * letters/digits/`_`/`.`/`:`/`-` separated by single spaces.
 */
export const OMP_SERVER_NAME_PATTERN = /^[a-zA-Z0-9_.:-]+(?: [a-zA-Z0-9_.:-]+)*$/;

/** Transports omp accepts in `mcp.json`. */
export const OMP_MCP_TRANSPORTS = ["stdio", "http", "streamable-http", "sse"] as const;

const MCP_EXPOSURES_SET = new Set<string>(["codemode", "deferred", "direct", "hidden"]);
const MCP_EXPOSURE_ALIASES: Readonly<Record<string, McpExposure>> = { "codemode-deferred": "codemode" };
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const STATELESS_PROTOCOL_VERSION = "2026-07-28";

/** Whether `name` satisfies omp's `validateServerName` rule. */
export function isValidOmpServerName(name: string): boolean {
  return name.length > 0 && name.length <= OMP_SERVER_NAME_MAX_LENGTH && OMP_SERVER_NAME_PATTERN.test(name);
}

/** User-level enable/disable override sets from `<agentDir>/mcp.json`. */
export interface OmpServerToggleSets {
  disabledServers: ReadonlySet<string>;
  enabledServers: ReadonlySet<string>;
}

/**
 * Effective enabled state for an MCP server under omp's precedence rule:
 * `!disabledServers.has(name) && (config.enabled !== false || enabledServers.has(name))`.
 */
export function ompMcpServerEnabled(
  name: string,
  entryEnabled: boolean,
  toggles: OmpServerToggleSets,
): boolean {
  return !toggles.disabledServers.has(name) && (entryEnabled || toggles.enabledServers.has(name));
}

/** Reads a `disabledServers` or `enabledServers` array into a deduplicated string list. */
export function parseOmpServerToggleList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) seen.add(item);
  }
  return [...seen];
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function resolveExposureAlias(value: unknown): unknown {
  return typeof value === "string" ? (MCP_EXPOSURE_ALIASES[value] ?? value) : value;
}

function resolveExposureAliases(value: Record<string, unknown>): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...value };
  if (value.exposure !== undefined) resolved.exposure = resolveExposureAlias(value.exposure);
  if (isRecord(value.toolExposure)) {
    resolved.toolExposure = Object.fromEntries(
      Object.entries(value.toolExposure).map(([tool, entry]) => [tool, resolveExposureAlias(entry)]),
    );
  }
  return resolved;
}

function checkExposures(entry: Record<string, unknown>): string | undefined {
  const { exposure, toolExposure } = entry;
  const exposures = '"codemode", "deferred", "direct", "hidden"';
  if (exposure !== undefined && (typeof exposure !== "string" || !MCP_EXPOSURES_SET.has(exposure))) {
    return `exposure must be one of ${exposures}`;
  }
  if (toolExposure !== undefined) {
    if (!isRecord(toolExposure)) return "toolExposure must map tool names to exposures";
    for (const [tool, value] of Object.entries(toolExposure)) {
      if (typeof value !== "string" || !MCP_EXPOSURES_SET.has(value)) {
        return `toolExposure "${tool}" must be one of ${exposures}`;
      }
    }
  }
  return undefined;
}

function isLoopbackRedirectUri(value: string): boolean {
  const url = parseUrl(value);
  return url !== undefined && url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname) && url.search === "" && url.hash === "";
}

function isClientMetadataDocumentCallback(callbackUrl: string | undefined): boolean {
  if (callbackUrl === undefined) return true;
  const url = parseUrl(callbackUrl);
  return url !== undefined && url.hostname !== "[::1]" && url.pathname === "/callback";
}

function validateOAuth(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return "oauth must be an object";
  if (value.clientId !== undefined && typeof value.clientId !== "string") return "oauth.clientId must be a string";
  if (value.clientSecret !== undefined && typeof value.clientSecret !== "string") return "oauth.clientSecret must be a string";
  const port = value.callbackPort;
  if (port !== undefined && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)) {
    return "oauth.callbackPort must be a port number";
  }
  if (value.callbackUrl !== undefined) {
    if (typeof value.callbackUrl !== "string" || !isLoopbackRedirectUri(value.callbackUrl)) {
      return "oauth.callbackUrl must be an http URI on localhost, 127.0.0.1, or [::1] without query or fragment";
    }
    const urlPort = parseUrl(value.callbackUrl)?.port;
    if (urlPort && port !== undefined && Number(urlPort) !== port) {
      return "oauth.callbackUrl and oauth.callbackPort name different ports";
    }
  }
  if (value.scope !== undefined && typeof value.scope !== "string") return "oauth.scope must be a string";
  if (value.clientName !== undefined && (typeof value.clientName !== "string" || !value.clientName.trim())) {
    return "oauth.clientName must be a non-empty string";
  }
  const registration = value.clientRegistration;
  if (registration !== undefined && registration !== "auto" && registration !== "dcr") {
    if (registration !== "cimd") return 'oauth.clientRegistration must be "auto", "dcr", or "cimd"';
    if (value.clientId !== undefined || value.clientName !== undefined) {
      return 'oauth.clientRegistration "cimd" cannot be combined with oauth.clientId or oauth.clientName';
    }
    if (!isClientMetadataDocumentCallback(typeof value.callbackUrl === "string" ? value.callbackUrl : undefined)) {
      return 'oauth.clientRegistration "cimd" requires oauth.callbackUrl on localhost or 127.0.0.1 with path /callback';
    }
  }
  const metadataUrl = value.authServerMetadataUrl;
  if (metadataUrl !== undefined) {
    const url = typeof metadataUrl === "string" ? parseUrl(metadataUrl) : undefined;
    if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname)))) {
      return "oauth.authServerMetadataUrl must be an https URL, or http on localhost, 127.0.0.1, or [::1]";
    }
  }
  return undefined;
}

function validateBaseFields(entry: Record<string, unknown>): string | undefined {
  const { enabled, timeout, description, protocol } = entry;
  if (enabled !== undefined && typeof enabled !== "boolean") return "enabled must be a boolean";
  if (protocol !== undefined && protocol !== "auto" && protocol !== STATELESS_PROTOCOL_VERSION) {
    return `protocol must be "auto" or "${STATELESS_PROTOCOL_VERSION}"`;
  }
  if (description !== undefined && typeof description !== "string") return "description must be a string";
  if (timeout !== undefined && (typeof timeout !== "number" || !(timeout > 0))) {
    return "timeout must be a positive number of seconds";
  }
  return undefined;
}

function validateHttpFields(entry: Record<string, unknown>, url: string): string | undefined {
  const parsed = parseUrl(url);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    return "url must be an http or https URL";
  }
  if (entry.headers !== undefined && !isStringRecord(entry.headers)) {
    return "headers must map names to strings";
  }
  const oauthError = validateOAuth(entry.oauth);
  if (oauthError) return oauthError;
  if (entry.auth !== undefined) {
    if (!isRecord(entry.auth) || typeof entry.auth.provider !== "string" || !entry.auth.provider) {
      return "auth.provider must be a provider name";
    }
    if (parsed.protocol !== "https:" && !LOOPBACK_HOSTS.includes(parsed.hostname)) {
      return "auth requires an https URL, or http on localhost, 127.0.0.1, or [::1]";
    }
  }
  return undefined;
}

function validateStdioFields(entry: Record<string, unknown>): string | undefined {
  const { args, env, cwd } = entry;
  if (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === "string"))) {
    return "args must be an array of strings";
  }
  if (env !== undefined && !isStringRecord(env)) return "env must map names to strings";
  if (cwd !== undefined && typeof cwd !== "string") return "cwd must be a string";
  return undefined;
}

/**
 * Validates one MCP server entry under omp's rules: omp server names
 * (allowing `.`, `:`, and single spaces, max 100 chars) and `stdio`, `http`,
 * `streamable-http`, and `sse` transports. Returns a copy with exposure
 * aliases resolved, or an error string.
 */
export function validateOmpMcpServerConfig(name: string, raw: unknown): McpServerConfig | string {
  if (!isValidOmpServerName(name)) {
    return `invalid server name "${name}" (use letters, digits, "_", ".", ":", "-", and single spaces, up to ${OMP_SERVER_NAME_MAX_LENGTH} characters)`;
  }
  if (!isRecord(raw)) return `server "${name}" must be an object`;
  const config = resolveExposureAliases(raw);
  const fieldsError = validateBaseFields(config);
  if (fieldsError) return `server "${name}": ${fieldsError}`;
  const exposureError = checkExposures(config);
  if (exposureError) return `server "${name}": ${exposureError}`;

  const { type, url, command } = config;
  if (typeof url === "string" && (type === undefined || type === "http" || type === "streamable-http" || type === "sse")) {
    const error = validateHttpFields(config, url);
    if (error) return `server "${name}": ${error}`;
    return config as unknown as McpServerConfig;
  }
  if (typeof command === "string" && (type === undefined || type === "stdio")) {
    const error = validateStdioFields(config);
    if (error) return `server "${name}": ${error}`;
    return config as unknown as McpServerConfig;
  }
  return `server "${name}" needs either "command" (stdio) or "url" (http/sse)`;
}
