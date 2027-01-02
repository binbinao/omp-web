import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { McpServerConfig } from "@earendil-works/pi-coding-agent";
import type {
  McpConfigFieldRef,
  McpConfigFileInfo,
  McpConfigFileProblem,
  McpResponse,
  McpScope,
  McpServerInfo,
  McpTransportKind,
  McpVariableReference,
} from "./api-types";
import { mcpConfigKey, mcpEntryConfigKey } from "./mcp-config-key";
import { jsonErrorMessage } from "./mcp-json-error";
import {
  OMP_CONFIG_DIR_NAME,
  ompMcpServerEnabled,
  type OmpServerToggleSets,
  parseOmpServerToggleList,
  validateOmpMcpServerConfig,
} from "./mcp-omp-config";
import { isMcpOverrideEntry, MCP_OVERRIDE_KEYS, mcpOverrideRefusal } from "./mcp-override";
import { maskArgs, maskCommand, maskUrl } from "./mcp-secrets";
import { mcpOAuthStoreKeys } from "./mcp-sign-out";
import { withMcpStatuses } from "./mcp-status";
import { findWebPasswordField, resolvedConfigValues, WEB_PASSWORD_VARIABLE } from "./mcp-transport";
import { realPathOrResolved, samePath } from "./paths";
import { hasParentDirectorySegment, isPathWithinRoots, resolveRealRoots } from "./path-security";
import { loadPiSdkInternals, type PiSdkInternals } from "./pi-sdk-internals";
import { errorCode, errorMessage } from "./errors";
import { isRecord } from "./is-record";

// What Settings › MCP lists: the entries of the global `<agentDir>/mcp.json`
// (and read-only `<agentDir>/.mcp.json`) and a project's `<cwd>/.omp/mcp.json`
// (and read-only `<cwd>/.omp/.mcp.json`), read from the files only. Nothing
// here spawns a process, opens a connection, or resolves a value — no `${VAR}`
// is expanded and no `!command` runs — so it never calls the SDK's transport,
// its value resolvers, `oauthSettings()`, or its OAuth credential store, which
// creates `mcp-auth.json` and a lock just to read it.
//
// Validation uses omp's server-name rule (letters, digits, `_`, `.`, `:`, `-`,
// and single spaces, max 100 chars) and supports `stdio`, `http`, and `sse`
// transports (`lib/mcp-omp-config.ts`). Enable/disable overrides are read from
// `disabledServers` and `enabledServers` in the user config file.

export type McpConfigReadInternals = Pick<
  PiSdkInternals,
  "validateMcpServerConfig" | "isCommandConfigValue" | "getConfigValueEnvVarNames"
>;

export function globalMcpConfigPath(agentDir: string): string {
  return join(agentDir, "mcp.json");
}

export function globalAltMcpConfigPath(agentDir: string): string {
  return join(agentDir, ".mcp.json");
}

export function projectMcpConfigPath(cwd: string): string {
  return join(cwd, OMP_CONFIG_DIR_NAME, "mcp.json");
}

export function projectAltMcpConfigPath(cwd: string): string {
  return join(cwd, OMP_CONFIG_DIR_NAME, ".mcp.json");
}

// `configKey`, which statuses are compared against: an HMAC of the entry's
// canonical JSON, never the JSON (`lib/mcp-config-key.ts`).
export { mcpConfigKey };
// How a project entry overrides a global server (`lib/mcp-override.ts`).
export { isMcpOverrideEntry, MCP_OVERRIDE_KEYS, mcpOverrideRefusal };
// The parser's message without the text it quotes (`lib/mcp-json-error.ts`).
export { jsonErrorMessage };

/** The largest project file that is parsed; it comes from a repository nobody may have trusted. */
export const PROJECT_MCP_CONFIG_MAX_BYTES = 1024 * 1024;
/**
 * The most servers a project file may declare to be listed. A repository's
 * file of 1 MiB holds tens of thousands of names, each of which would be
 * validated, hashed and sent to the panel (tens of megabytes) and to the trust
 * dialog; past this the file is reported as a problem instead, as one over
 * 1 MiB is.
 */
export const MCP_PROJECT_MAX_SERVERS = 200;
/** Windows defines neither flag; it has no FIFOs, and the real-path check still refuses a link that leads outside. */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK || 0) | (constants.O_NOFOLLOW || 0);

function problem(info: McpConfigFileInfo, reason: McpConfigFileProblem["reason"], error: string): void {
  info.problems.push({ reason, error });
}

/** What reading a resolved path gave: the text and the file's permission bits, or why it was not read. */
export type ResolvedConfigFileRead =
  | { ok: true; text: string; mode: number }
  | { ok: false; reason: Extract<McpConfigFileProblem["reason"], "not-a-file" | "too-large" | "unreadable">; error: string; code?: string };

/**
 * Read the file at `realPath`, which has no link left in it: opened once
 * without following a link swapped in since and without blocking on a FIFO,
 * then checked through what was opened. A FIFO or a device is never read.
 * The `mcp.json` writer (`lib/mcp-config-file.ts`) reads through this too.
 */
export function readResolvedConfigFile(realPath: string, maxBytes: number | undefined): ResolvedConfigFileRead {
  let fd: number | undefined;
  try {
    fd = openSync(realPath, OPEN_FLAGS);
    const stats = fstatSync(fd);
    const mode = stats.mode & 0o777;
    if (!stats.isFile()) return { ok: false, reason: "not-a-file", error: "not a regular file" };
    if (maxBytes === undefined) return { ok: true, text: readFileSync(fd, "utf8"), mode };
    if (stats.size > maxBytes) return { ok: false, reason: "too-large", error: `larger than ${maxBytes} bytes` };
    // One byte past the limit: a file still growing past it is not parsed.
    const limit = maxBytes + 1;
    const chunks: Buffer[] = [];
    let length = 0;
    while (length < limit) {
      const chunk = Buffer.alloc(Math.min(limit - length, 64 * 1024));
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      chunks.push(chunk.subarray(0, read));
      length += read;
    }
    if (length > maxBytes) return { ok: false, reason: "too-large", error: `larger than ${maxBytes} bytes` };
    return { ok: true, text: Buffer.concat(chunks, length).toString("utf8"), mode };
  } catch (error) {
    const code = errorCode(error);
    return { ok: false, reason: "unreadable", error: errorMessage(error), ...(code ? { code } : {}) };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readResolvedFile(realPath: string, info: McpConfigFileInfo, maxBytes: number | undefined): string | undefined {
  const read = readResolvedConfigFile(realPath, maxBytes);
  info.exists = true;
  if (read.ok) return read.text;
  problem(info, read.reason, read.error);
  return undefined;
}

/**
 * Reads a global MCP config file (`mcp.json` or read-only `.mcp.json`). A
 * symbolic link is followed wherever it leads, and a dangling one reads as no
 * file.
 */
function readGlobalFile(
  agentDir: string,
  fileName: "mcp.json" | ".mcp.json" = "mcp.json",
): { info: McpConfigFileInfo; text?: string } {
  const path = join(agentDir, fileName);
  const readOnly = fileName === ".mcp.json";
  const info: McpConfigFileInfo = {
    scope: "global",
    path,
    exists: false,
    ...(readOnly ? { readOnly: true } : {}),
    problems: [],
  };
  let realPath: string;
  try {
    realPath = realpathSync(path);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      info.exists = true;
      problem(info, "unreadable", errorMessage(error));
    }
    return { info };
  }
  if (!samePath(realPath, join(realPathOrResolved(agentDir), fileName))) info.realPath = realPath;
  return { info, text: readResolvedFile(realPath, info, undefined) };
}

/** Where a project's `.omp/mcp.json` (or `.omp/.mcp.json`) leads under the link rule. */
export type ProjectMcpConfigLocation =
  | { kind: "found"; path: string; realPath: string }
  | { kind: "missing"; path: string }
  | {
      kind: "refused";
      path: string;
      /** Where the link leads, when it leads somewhere. */
      realPath?: string;
      reason: Extract<McpConfigFileProblem["reason"], "link-dangling" | "link-outside" | "unreadable">;
      error: string;
    };

function isSymbolicLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    // Missing, or a folder above it is missing or a dangling link.
    return false;
  }
}

/**
 * The project file under the link rule: its real path, a link in the file or
 * in `.omp/` above it included, must be inside `allowedRoots`, and a dangling
 * link is refused rather than taken for a missing file.
 */
export function locateProjectMcpConfig(
  cwd: string,
  allowedRoots: Set<string>,
  fileName: "mcp.json" | ".mcp.json" = "mcp.json",
): ProjectMcpConfigLocation {
  const path = join(cwd, OMP_CONFIG_DIR_NAME, fileName);
  if (hasParentDirectorySegment(path)) return { kind: "refused", path, reason: "unreadable", error: "the path has a .. segment" };
  let realPath: string;
  try {
    realPath = realpathSync(path);
  } catch (error) {
    if (isSymbolicLink(path)) return { kind: "refused", path, reason: "link-dangling", error: "a symbolic link to nothing" };
    if (errorCode(error) !== "ENOENT") return { kind: "refused", path, reason: "unreadable", error: errorMessage(error) };
    return { kind: "missing", path };
  }
  if (!isPathWithinRoots(realPath, resolveRealRoots(allowedRoots))) {
    return { kind: "refused", path, realPath, reason: "link-outside", error: "a symbolic link outside the folders Omp Web may read" };
  }
  return { kind: "found", path, realPath };
}

/**
 * Where a project file that does not exist yet would be created, under the
 * same rule: inside the real `.omp/` folder when there is one, which must
 * resolve inside `allowedRoots` (a dangling `.omp` link is refused), else in a
 * `.omp/` the writer creates in the project folder's real path.
 */
export function projectMcpConfigCreatePath(
  cwd: string,
  allowedRoots: Set<string>,
): { ok: true; realPath: string } | { ok: false; reason: "link-dangling" | "link-outside" | "unreadable"; error: string } {
  const dir = join(cwd, OMP_CONFIG_DIR_NAME);
  if (hasParentDirectorySegment(dir)) return { ok: false, reason: "unreadable", error: "the path has a .. segment" };
  let realDir: string;
  try {
    realDir = realpathSync(dir);
  } catch (error) {
    if (isSymbolicLink(dir)) return { ok: false, reason: "link-dangling", error: "a symbolic link to nothing" };
    if (errorCode(error) !== "ENOENT") return { ok: false, reason: "unreadable", error: errorMessage(error) };
    try {
      realDir = join(realpathSync(cwd), OMP_CONFIG_DIR_NAME);
    } catch (cwdError) {
      return { ok: false, reason: "unreadable", error: errorMessage(cwdError) };
    }
  }
  if (!isPathWithinRoots(realDir, resolveRealRoots(allowedRoots))) {
    return { ok: false, reason: "link-outside", error: "a symbolic link outside the folders Omp Web may read" };
  }
  return { ok: true, realPath: join(realDir, "mcp.json") };
}

function readProjectFile(
  cwd: string,
  allowedRoots: Set<string>,
  fileName: "mcp.json" | ".mcp.json" = "mcp.json",
): { info: McpConfigFileInfo; text?: string } {
  const location = locateProjectMcpConfig(cwd, allowedRoots, fileName);
  const readOnly = fileName === ".mcp.json";
  const info: McpConfigFileInfo = {
    scope: "project",
    path: location.path,
    exists: false,
    ...(readOnly ? { readOnly: true } : {}),
    problems: [],
  };
  if (location.kind === "missing") return { info };
  const realPath = location.realPath;
  if (realPath !== undefined && !samePath(realPath, join(realPathOrResolved(cwd), OMP_CONFIG_DIR_NAME, fileName))) info.realPath = realPath;
  if (location.kind === "refused") {
    info.exists = true;
    problem(info, location.reason, location.error);
    return { info };
  }
  return { info, text: readResolvedFile(location.realPath, info, PROJECT_MCP_CONFIG_MAX_BYTES) };
}

interface ParsedConfigFile {
  entries: [name: string, value: unknown][];
  disabledServers: string[];
  enabledServers: string[];
}

/** The file's `mcpServers` entries and optional `disabledServers` / `enabledServers` arrays. */
function parseConfigText(info: McpConfigFileInfo, text: string): ParsedConfigFile {
  const source = text.replace(/^\uFEFF/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    problem(info, "unparsable", jsonErrorMessage(error, source));
    return { entries: [], disabledServers: [], enabledServers: [] };
  }
  if (!isRecord(parsed) || (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers))) {
    problem(info, "invalid-shape", 'expected an object with an "mcpServers" object');
    return { entries: [], disabledServers: [], enabledServers: [] };
  }
  const entries = Object.entries(isRecord(parsed.mcpServers) ? parsed.mcpServers : {});
  if (info.scope === "project" && entries.length > MCP_PROJECT_MAX_SERVERS) {
    problem(info, "too-many-servers", `declares ${entries.length} servers, more than ${MCP_PROJECT_MAX_SERVERS}`);
    return { entries: [], disabledServers: [], enabledServers: [] };
  }
  return {
    entries,
    disabledServers: parseOmpServerToggleList(parsed.disabledServers),
    enabledServers: parseOmpServerToggleList(parsed.enabledServers),
  };
}

/** What `mcp-auth.json` holds, by the SDK's keys: whether a record is there at all, and whether it has an access token. */
type McpAuthState = Map<string, { signedIn: boolean }>;

/**
 * The records `mcp-auth.json` holds, by their keys (`mcpOAuthStoreKeys()`:
 * name and URL, or URL alone for a record older versions wrote). Read raw and
 * never locked or created; undefined when the file cannot be read, so no
 * server is reported either way.
 */
function readAuthState(agentDir: string): McpAuthState | undefined {
  const path = join(agentDir, "mcp-auth.json");
  const state: McpAuthState = new Map();
  if (!existsSync(path)) return state;
  try {
    // No byte-order mark is stripped: the SDK's credential store strips none,
    // so it cannot read a file with one, and the state stays unknown.
    const text = readFileSync(path, "utf8");
    if (!text.trim()) return state;
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return state;
    for (const [key, value] of Object.entries(parsed)) {
      state.set(key, { signedIn: isRecord(value) && isRecord(value.tokens) && typeof value.tokens.access_token === "string" });
    }
    return state;
  } catch {
    return undefined;
  }
}

/**
 * What `mcp-auth.json` holds for server `name` at `url`, as the SDK's store
 * reads it: the record under its name and URL, else the one under the URL
 * alone (which the first server of the URL to connect takes over). Sign out
 * removes that record, whatever it holds (`McpOAuthCredentialStore.remove()`).
 */
function authStateOf(state: McpAuthState, name: string, url: string): { signedIn: boolean; stored: boolean } | undefined {
  let keys: { key: string; legacyKey: string };
  try {
    keys = mcpOAuthStoreKeys(name, url);
  } catch {
    return undefined;
  }
  const record = state.get(keys.key) ?? state.get(keys.legacyKey);
  return { signedIn: record?.signedIn ?? false, stored: record !== undefined };
}

/**
 * The transport a connection uses, decided as the SDK's `createDefaultTransport()`
 * (and Omp Web's factory, and the value walk in `resolvedConfigValues()`)
 * decide it: by whether the key `url` is present, whatever its value or
 * `type`. The validator decides differently — `{ type: "stdio", command, url }`
 * passes as stdio — but such an entry connects over HTTP, with its headers'
 * `!command`s, so that is what is reported. An entry the validator refuses
 * never connects, so it gets the validator's reading instead: a legacy SSE
 * entry has no transport.
 */
function transportOf(config: Record<string, unknown>, refused: boolean): McpTransportKind | undefined {
  const { type } = config;
  if (type === "sse") return typeof config.url === "string" || !refused ? "sse" : undefined;
  if (refused) {
    if (typeof config.url === "string" && (type === undefined || type === "http" || type === "streamable-http")) return "http";
    if (typeof config.command === "string" && (type === undefined || type === "stdio")) return "stdio";
    return undefined;
  }
  if ("url" in config) return "http";
  if ("command" in config) return "stdio";
  return undefined;
}

interface DescribeContext {
  internals: McpConfigReadInternals | undefined;
  authState: McpAuthState | undefined;
  /** Project entries are shown with their command and arguments as written (`McpConfigReadOptions.projectUntrusted`). */
  revealProjectCommands: boolean;
  /** User-level `disabledServers` / `enabledServers` override sets from `<agentDir>/mcp.json`. */
  toggles: OmpServerToggleSets;
}

interface DescribedServer {
  info: McpServerInfo;
  /** Whether omp would load it: valid, or not checked because the validator is unavailable. */
  loads: boolean;
  /** The entry has a `url` and a truthy `auth`, which is restricted to the global file. */
  sendsProviderToken: boolean;
  /** What was described: the entry as written, or for a project override the global entry with its keys. */
  value: unknown;
  /** The validator's copy of `value`; absent without the validator or when it refuses. */
  config?: McpServerConfig;
}

const TEMPLATE_REFERENCE = /\$(?:[$!]|\{([^}]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The variables a value that is not a `!command` reads, as the SDK's
 * `getConfigValueEnvVarNames()` parses them, for when its internals cannot be
 * loaded: `${NAME}` and `$NAME`, with `$$` and `$!` escaping a literal, and
 * `${…}` around anything but a name left as written.
 */
export function templateVariableNames(value: string): string[] {
  const names: string[] = [];
  for (const [, braced, bare] of value.matchAll(TEMPLATE_REFERENCE)) {
    const name = braced !== undefined ? (VARIABLE_NAME.test(braced) ? braced : undefined) : bare;
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

function fieldRef({ kind, name }: McpConfigFieldRef): McpConfigFieldRef {
  return name === undefined ? { kind } : { kind, name };
}

function describeServer(
  name: string,
  value: unknown,
  scope: McpScope,
  sourcePath: string,
  { internals, authState, revealProjectCommands, toggles }: DescribeContext,
  readOnly = false,
): DescribedServer {
  const validation = internals ? validateOmpMcpServerConfig(name, value) : undefined;
  const config: Record<string, unknown> = isRecord(value) ? value : {};
  // `mcpConfigKey()` is total; should it ever throw, the entry is listed as invalid,
  // rather than the whole file (and the global one with it) failing to list.
  let configKey = "";
  let keyError: string | undefined;
  try {
    configKey = mcpEntryConfigKey(value, validation);
  } catch (error) {
    keyError = `server "${name}": cannot be read: ${errorMessage(error)}`;
  }
  const entryEnabled = config.enabled !== false;
  const info: McpServerInfo = {
    name,
    scope,
    sourcePath,
    ...(readOnly ? { readOnly: true } : {}),
    configKey,
    enabled: ompMcpServerEnabled(name, entryEnabled, toggles),
    validated: internals !== undefined,
    envNames: isRecord(config.env) ? Object.keys(config.env) : [],
    headerNames: isRecord(config.headers) ? Object.keys(config.headers) : [],
    usesOAuth: false,
    commandFields: [],
    variableReferences: [],
    masked: false,
  };
  if (typeof validation === "string") info.invalidError = validation;
  if (!isRecord(value)) info.notAnObject = true;
  const transport = transportOf(config, typeof validation === "string");
  if (transport) info.transport = transport;
  if (validation !== undefined && typeof validation !== "string") {
    // The validator's copy, with `codemode-deferred` read as the `codemode` it now means.
    const validated = validation as McpServerConfig;
    info.exposure = validated.exposure ?? "codemode";
    const overrides = validated.toolExposure ? Object.keys(validated.toolExposure).length : 0;
    if (overrides > 0) info.toolExposureCount = overrides;
  }
  if (typeof config.description === "string" && config.description.trim()) info.description = config.description;

  const revealCommand = scope === "project" && revealProjectCommands;
  if (typeof config.command === "string") {
    const command = revealCommand ? { value: config.command, masked: false } : maskCommand(config.command);
    info.command = command.value;
    info.masked ||= command.masked;
  }
  if (Array.isArray(config.args)) {
    const strings = config.args.filter((arg): arg is string => typeof arg === "string");
    const args = revealCommand ? { args: strings, masked: false } : maskArgs(strings);
    info.args = args.args;
    info.masked ||= args.masked;
  }
  if (typeof config.cwd === "string") info.cwd = config.cwd;
  if (typeof config.url === "string") {
    const url = maskUrl(config.url);
    info.url = url.value;
    info.masked ||= url.masked;
  }
  const isRemote = transport === "http" || transport === "sse";
  if (isRemote && isRecord(config.auth) && typeof config.auth.provider === "string" && config.auth.provider) {
    info.authProvider = config.auth.provider;
  }
  info.usesOAuth = isRemote && !config.auth && !info.headerNames.some((header) => header.toLowerCase() === "authorization");
  if (info.usesOAuth && authState && typeof config.url === "string") {
    const stored = authStateOf(authState, name, config.url);
    if (stored) {
      info.signedIn = stored.signedIn;
      info.oauthStateStored = stored.stored;
    }
  }

  // Without the SDK's parser, a leading `!` is all that marks a command, and any
  // mention of the password counts, as it does for a command.
  const isCommand = internals ? (text: string) => internals.isCommandConfigValue(text) : (text: string) => text.startsWith("!");
  const values = resolvedConfigValues(config);
  info.commandFields = values.filter((field) => isCommand(field.value)).map(fieldRef);
  // Named, never expanded: these are the host's variables the entry hands to
  // its process or sends to its URL, which the trust dialog has to show.
  const variableNames = internals ? (text: string) => internals.getConfigValueEnvVarNames(text) : templateVariableNames;
  info.variableReferences = values
    .filter((field) => !isCommand(field.value))
    .map((field): McpVariableReference => ({ ...fieldRef(field), variables: variableNames(field.value) }))
    .filter((reference) => reference.variables.length > 0);
  const webPasswordField = internals
    ? findWebPasswordField(config, internals)
    : values.find((field) => field.value.toUpperCase().includes(WEB_PASSWORD_VARIABLE));
  if (webPasswordField) info.webPasswordField = fieldRef(webPasswordField);

  const sendsProviderToken = "url" in config && Boolean(config.auth);
  const described = {
    info,
    sendsProviderToken,
    value,
    ...(validation !== undefined && typeof validation !== "string" ? { config: validation as McpServerConfig } : {}),
  };
  if (keyError !== undefined) {
    info.invalidError ??= keyError;
    return { ...described, loads: false };
  }
  return { ...described, loads: internals ? typeof validation !== "string" : isRecord(value) };
}

/**
 * A project entry that overrides the global server of its name, read as
 * `loadMcpConfig()` reads one: it needs a global entry that loads (`base`)
 * and may set only `MCP_OVERRIDE_KEYS`; the global entry as the validator
 * returned it, with the override's keys in place of its own, is then
 * validated again and is what connects, so that is what the row describes.
 * Its command, arguments and URL are the user's own global entry's, masked as
 * that entry's are, whether or not the project is trusted.
 */
function describeOverride(
  name: string,
  value: Record<string, unknown>,
  base: DescribedServer | undefined,
  sourcePath: string,
  context: DescribeContext,
): DescribedServer {
  const keys = MCP_OVERRIDE_KEYS.filter((key) => Object.hasOwn(value, key));
  const refused = mcpOverrideRefusal(name, value, base !== undefined);
  if (refused !== undefined || base === undefined) {
    const described = describeServer(name, value, "project", sourcePath, context);
    described.info.invalidError = refused;
    described.info.override = { keys };
    return { ...described, loads: false };
  }
  const merged = { ...(base.config ?? (isRecord(base.value) ? base.value : {})), ...value };
  const described = describeServer(name, merged, "project", sourcePath, { ...context, revealProjectCommands: false });
  described.info.override = { keys };
  return described;
}

/**
 * Refuses `auth` in a project file, which would let a repository pick where a
 * provider's token goes.
 */
function refuseAsLoaderDoes(described: DescribedServer[]): void {
  for (const server of described) {
    if (!server.loads || server.info.override) continue;
    const { info } = server;
    if (info.scope === "project" && server.sendsProviderToken) {
      info.invalidError = `server "${info.name}": auth is only allowed in the global mcp.json`;
      server.loads = false;
    }
  }
}

export interface McpConfigReadOptions {
  agentDir: string;
  /** The project to read `.omp/mcp.json` (and read-only `.omp/.mcp.json`) from; must resolve inside `allowedRoots`. */
  project?: { cwd: string; allowedRoots: Set<string> };
  /** The SDK's value parsers; without them entries are listed unchecked. */
  internals?: McpConfigReadInternals;
  /** Show project command/args as written without masking. */
  projectUntrusted?: boolean;
}

export interface McpConfigRead {
  files: McpConfigFileInfo[];
  servers: McpServerInfo[];
}

function describeConfigs(options: McpConfigReadOptions): { files: McpConfigFileInfo[]; described: DescribedServer[] } {
  const global = readGlobalFile(options.agentDir, "mcp.json");
  const parsedGlobal = global.text !== undefined
    ? parseConfigText(global.info, global.text)
    : { entries: [] as [string, unknown][], disabledServers: [] as string[], enabledServers: [] as string[] };
  const toggles: OmpServerToggleSets = {
    disabledServers: new Set(parsedGlobal.disabledServers),
    enabledServers: new Set(parsedGlobal.enabledServers),
  };
  const context: DescribeContext = {
    internals: options.internals,
    authState: readAuthState(options.agentDir),
    revealProjectCommands: options.projectUntrusted === true,
    toggles,
  };
  const files: McpConfigFileInfo[] = [];
  const described: DescribedServer[] = [];

  files.push(global.info);
  for (const [name, value] of parsedGlobal.entries) {
    described.push(describeServer(name, value, "global", global.info.path, context, false));
  }

  const globalAlt = readGlobalFile(options.agentDir, ".mcp.json");
  if (globalAlt.info.exists || globalAlt.info.problems.length > 0) {
    files.push(globalAlt.info);
    if (globalAlt.text !== undefined) {
      const parsedAlt = parseConfigText(globalAlt.info, globalAlt.text);
      for (const [name, value] of parsedAlt.entries) {
        described.push(describeServer(name, value, "global", globalAlt.info.path, context, true));
      }
    }
  }

  if (options.internals) refuseAsLoaderDoes(described);
  if (options.project) {
    const loadedGlobals = new Map(described.filter((server) => server.loads).map((server) => [server.info.name, server]));
    const project = readProjectFile(options.project.cwd, options.project.allowedRoots, "mcp.json");
    files.push(project.info);
    if (project.text !== undefined) {
      const parsedProject = parseConfigText(project.info, project.text);
      for (const [name, value] of parsedProject.entries) {
        described.push(isRecord(value) && isMcpOverrideEntry(value)
          ? describeOverride(name, value, loadedGlobals.get(name), project.info.path, context)
          : describeServer(name, value, "project", project.info.path, context, false));
      }
    }

    const projectAlt = readProjectFile(options.project.cwd, options.project.allowedRoots, ".mcp.json");
    if (projectAlt.info.exists || projectAlt.info.problems.length > 0) {
      files.push(projectAlt.info);
      if (projectAlt.text !== undefined) {
        const parsedProjectAlt = parseConfigText(projectAlt.info, projectAlt.text);
        for (const [name, value] of parsedProjectAlt.entries) {
          described.push(describeServer(name, value, "project", projectAlt.info.path, context, true));
        }
      }
    }
    if (options.internals) refuseAsLoaderDoes(described);
  }
  const projectEntries = described.filter(({ info, loads }) => info.scope === "project" && loads);
  const projectNames = new Set(projectEntries.filter(({ info }) => !info.override).map(({ info }) => info.name));
  const overrideNames = new Set(projectEntries.filter(({ info }) => info.override).map(({ info }) => info.name));
  const shadowedNames = new Set<string>();
  for (const { info } of described) {
    if (info.scope !== "global") continue;
    if (projectNames.has(info.name)) {
      info.shadowedByProject = true;
      shadowedNames.add(info.name);
    }
    if (overrideNames.has(info.name)) info.overriddenByProject = true;
  }
  for (const { info } of described) {
    if (info.scope === "project" && shadowedNames.has(info.name)) info.replacesGlobal = true;
  }
  return { files, described };
}

/** The servers of the global and project files (including read-only `.mcp.json` variants). */
export function readMcpServerConfigs(options: McpConfigReadOptions): McpConfigRead {
  const { files, described } = describeConfigs(options);
  return { files, servers: described.map(({ info }) => info) };
}

/** A listed entry with what a session would connect for it; for a route, never for the browser. */
export interface McpServerDefinition {
  info: McpServerInfo;
  /** The validator's copy of the entry; absent when invalid (`info.invalidError` says why). */
  config?: McpServerConfig;
}

/** Entry `name` of `scope` as the listing reads it; undefined when not listed. */
export function readMcpServerDefinition(options: McpConfigReadOptions & { scope: McpScope; name: string }): McpServerDefinition | undefined {
  const found = describeConfigs(options).described
    .find(({ info }) => info.scope === options.scope && info.name === options.name);
  if (!found) return undefined;
  return found.info.invalidError === undefined && found.config ? { info: found.info, config: found.config } : { info: found.info };
}

/** One entry as its file holds it, for a route that connects or modifies it; never sent to the browser. */
export type McpServerEntryRead =
  | {
      ok: true;
      /** The raw entry, literal values included. */
      value: unknown;
      /** The configured path of its file, as `McpServerInfo.sourcePath` names it. */
      sourcePath: string;
      /** True when the entry comes from a read-only `.mcp.json` file. */
      readOnly?: boolean;
    }
  | {
      ok: false;
      /** A problem of the file (its servers are not listed), or `server-missing`. */
      reason: Exclude<McpConfigFileProblem["reason"], "auto-enable-codemode-invalid"> | "server-missing";
      error: string;
      path: string;
    };

/**
 * The entry `name` of the global files (`mcp.json`, then `.mcp.json`) or the
 * project's (`.omp/mcp.json`, then `.omp/.mcp.json`), read under the link rule.
 */
export function readMcpServerEntry(options: {
  agentDir: string;
  scope: McpScope;
  name: string;
  /** Required for a project entry. */
  project?: { cwd: string; allowedRoots: Set<string> };
}): McpServerEntryRead {
  const { scope, name, project } = options;
  if (scope === "project" && !project) throw new Error("a project entry needs the project");
  const primary = scope === "global" || !project
    ? readGlobalFile(options.agentDir, "mcp.json")
    : readProjectFile(project.cwd, project.allowedRoots, "mcp.json");
  const primaryParsed = primary.text === undefined ? undefined : parseConfigText(primary.info, primary.text);
  for (const fileProblem of primary.info.problems) {
    if (fileProblem.reason !== "auto-enable-codemode-invalid") {
      return { ok: false, reason: fileProblem.reason, error: fileProblem.error, path: primary.info.path };
    }
  }
  const foundPrimary = primaryParsed?.entries.find(([entryName]) => entryName === name);
  if (foundPrimary) return { ok: true, value: foundPrimary[1], sourcePath: primary.info.path };

  const alt = scope === "global" || !project
    ? readGlobalFile(options.agentDir, ".mcp.json")
    : readProjectFile(project.cwd, project.allowedRoots, ".mcp.json");
  if (alt.info.exists || alt.info.problems.length > 0) {
    const altParsed = alt.text === undefined ? undefined : parseConfigText(alt.info, alt.text);
    const foundAlt = altParsed?.entries.find(([entryName]) => entryName === name);
    if (foundAlt) return { ok: true, value: foundAlt[1], sourcePath: alt.info.path, readOnly: true };
  }
  return { ok: false, reason: "server-missing", error: `${primary.info.path} does not define MCP server "${name}"`, path: primary.info.path };
}

// ---------------------------------------------------------------------------
// GET /api/mcp
// ---------------------------------------------------------------------------

export interface McpOverviewOptions {
  agentDir: string;
  project?: { cwd: string; allowedRoots: Set<string> };
  environment?: NodeJS.ProcessEnv;
}

/**
 * Everything Settings › MCP shows, from files and process state only.
 */
export async function readMcpOverview(options: McpOverviewOptions): Promise<McpResponse> {
  const { agentDir, project } = options;
  const internals = await loadPiSdkInternals();
  const { files, servers } = readMcpServerConfigs({
    agentDir,
    project,
    internals: internals.ok ? internals : undefined,
  });
  const listedFiles = files.filter((file) => !file.problems.some((item) => item.reason !== "auto-enable-codemode-invalid"));
  return {
    mcp: internals.ok
      ? { available: true }
      : {
        available: false,
        reason: "internals-unavailable",
        error: "Omp Web cannot load the SDK's MCP modules",
        detail: internals.reason,
      },
    files,
    servers: withMcpStatuses(servers, listedFiles),
    ...(project ? { project: { cwd: project.cwd } } : {}),
  };
}
