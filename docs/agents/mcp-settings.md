# Settings › MCP: reads, panel and writes

Omp Web manages `omp`'s MCP configuration directly (ADR 0012). There is no
project trust gate (`trust.json` / `ProjectTrustDialog`), no raw pi syntax
toggle, and no Code mode pane.

## Files and precedence

- Global user config: `<agentDir>/mcp.json` (writable; resolved via
  `settingsAgentDir()` / `resolveOmpAgentDir()`, never hardcoded).
- Global alternate config: `<agentDir>/.mcp.json` (read-only when present).
- Project config: `<cwd>/.omp/mcp.json` (writable; validated against allowed
  file roots and link rules in `lib/mcp-config-read.ts`).
- Project alternate config: `<cwd>/.omp/.mcp.json` (read-only when present).

Read-only `.mcp.json` entries carry `readOnly: true` on both
`McpConfigFileInfo` and `McpServerInfo`. Removing them or changing their
exposure returns 409 `read-only`. Enabling or disabling them still works
because toggles are stored in `<agentDir>/mcp.json`.

## Validation and transports (`lib/mcp-omp-config.ts`)

- Server names follow `omp`'s `validateServerName` rule: non-empty, max 100
  characters, `/^[a-zA-Z0-9_.:-]+(?: [a-zA-Z0-9_.:-]+)*$/` (allows `.`, `:`,
  and single spaces).
- Transports: `stdio`, `http` (including `streamable-http`), and `sse`.
- `validateOmpMcpServerConfig()` runs locally so the SDK's stricter pi-only
  name regex and SSE refusal do not reject omp-valid configs.
- `lib/mcp-config-read.ts` reads files only (never spawns servers, resolves
  `${VAR}`, or executes `!command`). `command`, `args`, and `url` are masked
  through `lib/mcp-secrets.ts`, and env/header values never leave the server.
- Unused `readProjectMcpServers` and `projectTrustedByDecision` remnants have
  been removed.

## Enable/disable toggles (`lib/mcp-config-file.ts`)

- Effective enabled state follows `omp`'s rule:
  `!disabledServers.has(name) && (config.enabled !== false || enabledServers.has(name))`.
- `setOmpMcpServersEnabled()` writes `disabledServers` and `enabledServers`
  arrays in `<agentDir>/mcp.json` under the per-file queue and
  `proper-lockfile` lock with atomic temp-file replacement (mode 0600).
- `POST /api/mcp` (`enable`, `disable`, `set-enabled`) uses
  `setOmpMcpServersEnabled()` for global, project `.omp/mcp.json`, and
  read-only `.mcp.json` servers alike.

## Writes (`app/api/mcp/route.ts`)

- `GET /api/mcp?cwd=<folder>` validates `cwd` when supplied and returns
  global + project files/servers (with `project: { cwd }` and no `trust` or
  `codemode`).
- `POST /api/mcp` supports `enable`, `disable`, `set-enabled`, `set-exposure`,
  `remove`, `undo`, `add`, and `sign-out` for both `global` and `project`
  scopes with no trust refusal.
- `add`, `remove`, `set-exposure`, and `undo` write to `<agentDir>/mcp.json`
  (global) or `<cwd>/.omp/mcp.json` (project). Read-only `.mcp.json` targets
  return 409 `read-only` for `remove` and `set-exposure`.
- `lib/mcp-undo.ts` holds removed entries in memory for 60 s and restores them
  at their previous position.

## Panel (`components/McpConfig.tsx`, `components/mcp-config-helpers.ts`)

- Lists project (`.omp/mcp.json` + `.omp/.mcp.json`) and global (`mcp.json` +
  `.mcp.json`) groups.
- Shows `stdio`, `HTTP`, and `SSE` transports.
- Disables Remove and exposure dropdown on `readOnly` entries while keeping
  the enable/disable switch active.
- Shows `mcp.reason.read-only` as the heading note for read-only `.mcp.json`
  entries.
- Uses `~/.omp/agent/mcp.json` as the fallback display path when no global file
  info is present.
