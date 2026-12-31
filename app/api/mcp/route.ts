import { NextResponse } from "next/server";
import type { McpExposure } from "@earendil-works/pi-coding-agent";
import type {
  McpActionItemResult,
  McpActionResponse,
  McpErrorResponse,
  McpRefusalReason,
  McpResponse,
  McpScope,
  McpServerRef,
} from "@/lib/api-types";
import {
  insertMcpServer,
  isMcpConfigWriteError,
  type McpConfigFileTarget,
  type OmpServerToggleTarget,
  removeMcpServer,
  setMcpServerExposure,
  setOmpMcpServersEnabled,
} from "@/lib/mcp-config-file";
import {
  MCP_ADD_MAX_TEXT,
  prepareMcpAdd,
  readMcpAddSecretReferences,
  readMcpAddValues,
  type McpAddRefusal,
  type McpAddRequest,
} from "@/lib/mcp-add";
import { readMcpOverview, readMcpServerConfigs, readMcpServerEntry } from "@/lib/mcp-config-read";
import {
  isMcpEntryRefusal,
  type McpEntryRefusal,
  mcpInternalsOrRefusal,
  mcpRefusalResponse,
  readMcpScope,
  readMcpServerConfig,
  readMcpServerName,
  validateMcpProject,
} from "@/lib/mcp-entry-request";
import { MCP_EXPOSURES, isMcpExposure, suggestFreeName } from "@/lib/mcp-import";
import { mcpOAuthUrl, signOutMcpServer } from "@/lib/mcp-sign-in";
import { forgetMcpEntryStatuses } from "@/lib/mcp-status";
import { findWebPasswordField } from "@/lib/mcp-transport";
import { holdRemovedEntry, returnRemovedEntry, takeRemovedEntry } from "@/lib/mcp-undo";
import type { PiSdkInternals } from "@/lib/pi-sdk-internals";
import { settingsAgentDir } from "@/lib/omp-rpc/omp-runtime";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { errorMessage } from "@/lib/errors";
import { isRecord } from "@/lib/is-record";

export const dynamic = "force-dynamic";

// Settings › MCP (omp-native, ADR 0012). GET reads files only: global
// `<agentDir>/mcp.json` (+ read-only `<agentDir>/.mcp.json`) and, when `cwd`
// is provided, project `<cwd>/.omp/mcp.json` (+ read-only `<cwd>/.omp/.mcp.json`).
// Nothing here spawns a server, opens a connection, or runs a `!command`.
//
// Enable/disable writes `disabledServers` and `enabledServers` in the user
// config file (`<agentDir>/mcp.json`) matching omp's precedence rule.
// `add` / `remove` / `set-exposure` / `undo` write to the writable `mcp.json`
// for the target scope; read-only `.mcp.json` entries return 409 `read-only`.

type Project = { cwd: string; allowedRoots: Set<string> };

type RefusalParams = Omit<McpErrorResponse, "error" | "reason">;

/** A typed refusal: the whole answer of a request, or one server's result in a bulk switch. */
class Refusal {
  constructor(
    readonly status: number,
    readonly reason: McpRefusalReason,
    readonly error: string,
    readonly params: RefusalParams = {},
  ) {}

  response() {
    return mcpRefusalResponse(this.status, this.reason, this.error, this.params);
  }

  item(server: McpServerRef): McpActionItemResult {
    return { ...server, error: this.error, reason: this.reason };
  }
}

function asRefusal(refused: McpEntryRefusal): Refusal {
  const { error, reason, ...params } = refused.body;
  return new Refusal(refused.status, reason, error, params);
}

async function validateProject(value: unknown): Promise<Project | Refusal> {
  const result = await validateMcpProject(value);
  return isMcpEntryRefusal(result) ? asRefusal(result) : result;
}

// GET /api/mcp?cwd=<absolute project folder>
export async function GET(req: Request) {
  const cwdParam = new URL(req.url).searchParams.get("cwd");
  let project: Project | undefined;
  if (cwdParam !== null && cwdParam.length > 0) {
    const validated = await validateProject(cwdParam);
    if (validated instanceof Refusal) return validated.response();
    project = validated;
  }

  try {
    return NextResponse.json((await readMcpOverview({ agentDir: settingsAgentDir(), project })) satisfies McpResponse);
  } catch (error) {
    return mcpRefusalResponse(500, "internal", errorMessage(error));
  }
}

function writeTarget(scope: McpScope, project: Project | undefined, agentDir: string): McpConfigFileTarget | Refusal {
  if (scope === "global") return { scope: "global", agentDir };
  if (!project) return new Refusal(400, "invalid-request", "A project server needs the project's cwd");
  return { scope: "project", cwd: project.cwd, allowedRoots: project.allowedRoots };
}

function writeRefusal(error: unknown): Refusal {
  if (isMcpConfigWriteError(error)) {
    const params = { path: error.path, ...(error.serverName !== undefined ? { name: error.serverName } : {}) };
    if (error.reason === "unreadable") return new Refusal(500, "internal", error.message, params);
    return new Refusal(409, error.reason, error.message, params);
  }
  return new Refusal(500, "internal", errorMessage(error));
}

async function mcpWritable(): Promise<PiSdkInternals | Refusal> {
  const internals = await mcpInternalsOrRefusal("changes no MCP server");
  return isMcpEntryRefusal(internals) ? asRefusal(internals) : internals;
}

const MAX_BULK_SERVERS = 500;

function readServerList(value: unknown): McpServerRef[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BULK_SERVERS) return undefined;
  const servers = new Map<string, McpServerRef>();
  for (const item of value) {
    const scope = isRecord(item) ? readMcpScope(item.scope) : undefined;
    const name = isRecord(item) ? readMcpServerName(item.name) : undefined;
    if (!scope || name === undefined) return undefined;
    servers.set(`${scope}\0${name}`, { scope, name });
  }
  return [...servers.values()];
}

async function overviewResponse(agentDir: string, project: Project | undefined, extra: Omit<McpActionResponse, keyof McpResponse> = {}) {
  try {
    const overview = await readMcpOverview({ agentDir, project });
    return NextResponse.json({ ...overview, ...extra } satisfies McpActionResponse);
  } catch (error) {
    return mcpRefusalResponse(500, "internal", errorMessage(error));
  }
}

function resolveToggleTarget(
  agentDir: string,
  project: Project | undefined,
  internals: PiSdkInternals,
  server: McpServerRef,
  enabled: boolean,
): OmpServerToggleTarget | Refusal {
  if (server.scope === "project" && !project) {
    return new Refusal(400, "invalid-request", "A project server needs the project's cwd");
  }
  const read = readMcpServerEntry({ agentDir, scope: server.scope, name: server.name, ...(server.scope === "project" ? { project } : {}) });
  if (!read.ok) {
    const params = { path: read.path, ...(read.reason === "server-missing" ? { name: server.name } : {}) };
    if (read.reason === "unreadable") return new Refusal(500, "internal", read.error, params);
    return new Refusal(409, read.reason, read.error, params);
  }
  if (!isRecord(read.value)) {
    return new Refusal(
      409,
      "entry-not-object",
      `${read.sourcePath} defines MCP server "${server.name}" as something other than an object, so it has nothing to switch`,
      { path: read.sourcePath, name: server.name },
    );
  }
  if (enabled && findWebPasswordField(read.value, internals)) {
    return new Refusal(409, "web-password", `"${server.name}" references PI_WEB_PASSWORD, so Omp Web does not turn it on`, { name: server.name });
  }
  return { name: server.name, entryEnabled: read.value.enabled !== false };
}

async function switchServer(
  agentDir: string,
  project: Project | undefined,
  internals: PiSdkInternals,
  server: McpServerRef,
  enabled: boolean,
) {
  const toggle = resolveToggleTarget(agentDir, project, internals, server, enabled);
  if (toggle instanceof Refusal) return toggle.response();
  try {
    await setOmpMcpServersEnabled(agentDir, [toggle], enabled);
  } catch (error) {
    return writeRefusal(error).response();
  }
  return overviewResponse(agentDir, project);
}

async function switchServers(
  agentDir: string,
  project: Project | undefined,
  internals: PiSdkInternals,
  servers: McpServerRef[],
  enabled: boolean,
) {
  const results = new Map<string, McpActionItemResult>();
  const key = (server: McpServerRef) => `${server.scope}\0${server.name}`;
  const validTargets: { server: McpServerRef; toggle: OmpServerToggleTarget }[] = [];

  for (const server of servers) {
    const toggle = resolveToggleTarget(agentDir, project, internals, server, enabled);
    if (toggle instanceof Refusal) results.set(key(server), toggle.item(server));
    else validTargets.push({ server, toggle });
  }

  if (validTargets.length > 0) {
    try {
      await setOmpMcpServersEnabled(agentDir, validTargets.map((item) => item.toggle), enabled);
      for (const { server } of validTargets) results.set(key(server), server);
    } catch (error) {
      const failure = writeRefusal(error);
      for (const { server } of validTargets) results.set(key(server), failure.item(server));
    }
  }
  return overviewResponse(agentDir, project, { results: servers.map((server) => results.get(key(server)) ?? server) });
}

function readOnlyRefusal(sourcePath: string, name: string): Refusal {
  return new Refusal(409, "read-only", `${sourcePath} is read-only (.mcp.json); edit the file directly`, { path: sourcePath, name });
}

async function setServerExposure(
  agentDir: string,
  project: Project | undefined,
  server: McpServerRef,
  exposure: McpExposure,
) {
  const target = writeTarget(server.scope, project, agentDir);
  if (target instanceof Refusal) return target.response();
  const read = readMcpServerEntry({ agentDir, scope: server.scope, name: server.name, ...(server.scope === "project" ? { project } : {}) });
  if (read.ok && read.readOnly) return readOnlyRefusal(read.sourcePath, server.name).response();
  try {
    const { value: outcome, path } = await setMcpServerExposure(target, server.name, exposure);
    if (outcome.outcome === "missing") {
      return mcpRefusalResponse(409, "server-missing", `${path} does not define MCP server "${server.name}"`, { path, name: server.name });
    }
    if (outcome.outcome === "not-an-object") {
      return mcpRefusalResponse(
        409,
        "entry-not-object",
        `${path} defines MCP server "${server.name}" as something other than an object, so it has nothing to switch`,
        { path, name: server.name },
      );
    }
  } catch (error) {
    return writeRefusal(error).response();
  }
  return overviewResponse(agentDir, project);
}

async function removeServer(agentDir: string, project: Project | undefined, server: McpServerRef) {
  const target = writeTarget(server.scope, project, agentDir);
  if (target instanceof Refusal) return target.response();
  const read = readMcpServerEntry({ agentDir, scope: server.scope, name: server.name, ...(server.scope === "project" ? { project } : {}) });
  if (read.ok && read.readOnly) return readOnlyRefusal(read.sourcePath, server.name).response();
  let removed: Awaited<ReturnType<typeof removeMcpServer>>;
  try {
    removed = await removeMcpServer(target, server.name);
  } catch (error) {
    return writeRefusal(error).response();
  }
  const { token, expiresAt } = holdRemovedEntry({
    ...server,
    path: removed.path,
    ...(target.scope === "project" ? { cwd: target.cwd } : {}),
    entry: removed.value.entry,
    index: removed.value.index,
  });
  return overviewResponse(agentDir, project, {
    undo: { ...server, token, path: removed.path, expiresInMs: Math.max(0, expiresAt - Date.now()) },
  });
}

async function undoRemoval(agentDir: string, project: Project | undefined, token: string) {
  const held = takeRemovedEntry(token);
  if (!held) return mcpRefusalResponse(410, "undo-unavailable", "Nothing to undo: the removal is unknown, already undone, or older than 60 seconds");
  const server = { scope: held.scope, name: held.name };
  let failure: Refusal | undefined;
  try {
    let heldProject: Project | undefined;
    if (held.scope === "project") {
      const result = await validateProject(held.cwd);
      if (result instanceof Refusal) failure = result;
      else heldProject = result;
    }
    if (!failure) {
      const target = writeTarget(held.scope, heldProject, agentDir);
      if (target instanceof Refusal) failure = target;
      else await insertMcpServer(target, held.name, held.entry, held.index);
    }
  } catch (error) {
    failure = isMcpConfigWriteError(error) && error.reason === "name-taken"
      ? new Refusal(409, "undo-name-taken", `${error.path} defines "${held.name}" again, so the removal is not undone`, {
          path: error.path,
          name: held.name,
        })
      : writeRefusal(error);
  }
  if (failure) {
    returnRemovedEntry(held);
    return failure.response();
  }
  return overviewResponse(agentDir, project, { restored: server });
}

async function signOutServer(agentDir: string, project: Project | undefined, internals: PiSdkInternals, server: McpServerRef) {
  const target = writeTarget(server.scope, project, agentDir);
  if (target instanceof Refusal) return target.response();
  const { name } = server;
  const read = readMcpServerEntry({ agentDir, scope: server.scope, name, ...(server.scope === "project" ? { project } : {}) });
  if (!read.ok) {
    const params = { path: read.path, ...(read.reason === "server-missing" ? { name } : {}) };
    if (read.reason === "unreadable") return mcpRefusalResponse(500, "internal", read.error, params);
    return mcpRefusalResponse(409, read.reason, read.error, params);
  }
  if (!isRecord(read.value)) {
    return mcpRefusalResponse(409, "entry-not-object", `${read.sourcePath} defines MCP server "${name}" as something other than an object`, { name });
  }
  const resolved = readMcpServerConfig({ agentDir, project, internals, scope: server.scope, name });
  if (typeof resolved === "string") return mcpRefusalResponse(409, "server-invalid", resolved, { name });
  const url = mcpOAuthUrl(resolved.config);
  if (url === undefined) {
    return mcpRefusalResponse(409, "sign-in-not-oauth", `MCP server "${name}" does not use OAuth: only an HTTP server without an Authorization header does`, { name });
  }
  const removed = signOutMcpServer(name, url, agentDir, internals);
  forgetMcpEntryStatuses({ scope: server.scope, sourcePath: read.sourcePath, name });
  return overviewResponse(agentDir, project, { signedOut: { ...server, removed } });
}

function namesInFile(agentDir: string, project: Project | undefined, scope: McpScope, internals: PiSdkInternals): string[] {
  try {
    const { servers } = readMcpServerConfigs({ agentDir, project: scope === "project" ? project : undefined, internals });
    return servers.filter((server) => server.scope === scope && !server.readOnly).map((server) => server.name);
  } catch {
    return [];
  }
}

function addRefusal({ status, reason, error, name, suggestedName, notes, names, fields }: McpAddRefusal): Refusal {
  return new Refusal(status, reason, error, {
    ...(name !== undefined ? { name } : {}),
    ...(suggestedName !== undefined ? { suggestedName } : {}),
    ...(notes ? { notes } : {}),
    ...(names ? { names } : {}),
    ...(fields ? { fields } : {}),
  });
}

function insertRefusal(error: unknown, agentDir: string, project: Project | undefined, scope: McpScope, internals: PiSdkInternals): Refusal {
  if (isMcpConfigWriteError(error) && error.reason === "name-taken" && error.serverName !== undefined) {
    const suggestedName = suggestFreeName(error.serverName, namesInFile(agentDir, project, scope, internals));
    return new Refusal(409, "name-taken", error.message, { path: error.path, name: error.serverName, suggestedName });
  }
  return writeRefusal(error);
}

function readAddRequest(body: Record<string, unknown>): McpAddRequest | Refusal {
  const scope = readMcpScope(body.scope);
  const values = readMcpAddValues(body.values);
  const secretReferences = readMcpAddSecretReferences(body.secretReferences);
  const server = body.server === undefined ? 0 : body.server;
  const confirm = body.confirmHostEnv === undefined ? [] : body.confirmHostEnv;
  if (
    typeof body.text !== "string" || body.text.length > MCP_ADD_MAX_TEXT || !scope || !values || !secretReferences
    || typeof server !== "number" || !Number.isInteger(server) || server < 0
    || (body.name !== undefined && readMcpServerName(body.name) === undefined)
    || !Array.isArray(confirm) || confirm.length > 100 || !confirm.every((name) => typeof name === "string")
  ) {
    return new Refusal(400, "invalid-request", `add needs text (at most ${MCP_ADD_MAX_TEXT} characters), scope, and optionally values, secretReferences, server, name and confirmHostEnv`);
  }
  return {
    text: body.text,
    values,
    secretReferences,
    server,
    ...(typeof body.name === "string" ? { name: body.name } : {}),
    scope,
    confirmHostEnv: confirm as string[],
  };
}

async function addServer(
  agentDir: string,
  project: Project | undefined,
  internals: PiSdkInternals,
  body: Record<string, unknown>,
) {
  const request = readAddRequest(body);
  if (request instanceof Refusal) return request.response();
  const { scope } = request;
  const target = writeTarget(scope, project, agentDir);
  if (target instanceof Refusal) return target.response();
  const prepared = prepareMcpAdd(request, { takenNames: namesInFile(agentDir, project, scope, internals), internals });
  if (!prepared.ok) return addRefusal(prepared).response();
  const { name, entry } = prepared;

  let path: string;
  try {
    ({ path } = await insertMcpServer(target, name, entry));
  } catch (error) {
    return insertRefusal(error, agentDir, project, scope, internals).response();
  }
  return overviewResponse(agentDir, project, { added: { scope, name, path } });
}

// POST /api/mcp body: { action, cwd?, ... }
//   enable | disable | remove | sign-out: { scope, name }
//   set-enabled: { enabled, servers: [{ scope, name }] } → per-server `results`
//   set-exposure: { scope, name, exposure }
//   undo: { token } (from a remove's `undo`)
//   add: { text, scope, values?, secretReferences?, server?, name?, confirmHostEnv? }
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return mcpRefusalResponse(403, "request-denied", "Untrusted API request");
  if (!hasJsonContentType(req)) return mcpRefusalResponse(415, "content-type", "Content-Type must be application/json");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return mcpRefusalResponse(400, "invalid-request", "Invalid JSON body");
  }
  if (!isRecord(body)) return mcpRefusalResponse(400, "invalid-request", "Expected a JSON object");

  let project: Project | undefined;
  if (body.cwd !== undefined) {
    const validated = await validateProject(body.cwd);
    if (validated instanceof Refusal) return validated.response();
    project = validated;
  }

  const internals = await mcpWritable();
  if (internals instanceof Refusal) return internals.response();
  const agentDir = settingsAgentDir();

  try {
    switch (body.action) {
      case "enable":
      case "disable":
      case "remove":
      case "sign-out": {
        const scope = readMcpScope(body.scope);
        const name = readMcpServerName(body.name);
        if (!scope || name === undefined) return mcpRefusalResponse(400, "invalid-request", "scope must be \"global\" or \"project\", and name a server name");
        if (body.action === "remove") return await removeServer(agentDir, project, { scope, name });
        if (body.action === "sign-out") return await signOutServer(agentDir, project, internals, { scope, name });
        return await switchServer(agentDir, project, internals, { scope, name }, body.action === "enable");
      }
      case "set-enabled": {
        const servers = readServerList(body.servers);
        if (typeof body.enabled !== "boolean" || !servers) {
          return mcpRefusalResponse(400, "invalid-request", `enabled must be a boolean, and servers a list of 1 to ${MAX_BULK_SERVERS} { scope, name }`);
        }
        return await switchServers(agentDir, project, internals, servers, body.enabled);
      }
      case "set-exposure": {
        const scope = readMcpScope(body.scope);
        const name = readMcpServerName(body.name);
        if (!scope || name === undefined || !isMcpExposure(body.exposure)) {
          return mcpRefusalResponse(400, "invalid-request", `scope must be "global" or "project", name a server name, and exposure one of ${MCP_EXPOSURES.join(", ")}`);
        }
        return await setServerExposure(agentDir, project, { scope, name }, body.exposure);
      }
      case "undo": {
        if (typeof body.token !== "string" || body.token.length === 0 || body.token.length > 100) {
          return mcpRefusalResponse(400, "invalid-request", "token must be the token a remove answered with");
        }
        return await undoRemoval(agentDir, project, body.token);
      }
      case "add":
        return await addServer(agentDir, project, internals, body);
      default:
        return mcpRefusalResponse(400, "invalid-request", "action must be add, enable, disable, remove, set-enabled, set-exposure, undo or sign-out");
    }
  } catch (error) {
    return mcpRefusalResponse(500, "internal", errorMessage(error));
  }
}
