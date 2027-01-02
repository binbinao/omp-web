# Settings › MCP: adding servers

## Add flow (`lib/mcp-add.ts`, `components/McpAddServer.tsx`, `components/mcp-add-helpers.ts`)

- The browser sends the pasted text and user-filled values (never a raw config)
  to `POST /api/mcp { action: "add", text, scope, values?, secretReferences?, server?, name?, confirmHostEnv? }`.
- `prepareMcpAdd()` re-parses `text` with `lib/mcp-import.ts`, fills values and
  `secretReferences`, validates with `validateOmpMcpServerConfig()`
  (`lib/mcp-omp-config.ts`), rejects `OMP_WEB_PASSWORD` (`web-password`), blocks
  literal secrets in project `.omp/mcp.json` (`secret-global-only`), and asks
  for confirmation before sending host environment variables in HTTP/SSE headers
  or `oauth.clientSecret` (`host-env-confirm`).
- There is no raw pi syntax toggle (`rawPi`), no `pi mcp add` source, no
  `pi-help` note, no `looks-like-pi-config` note, and no project trust step
  (`trustFolder` / `ProjectTrustDialog`).
- Both `global` (`<agentDir>/mcp.json`) and `project` (`<cwd>/.omp/mcp.json`)
  are directly writable when a project is open. Fallback path display uses
  `/.omp/mcp.json`.

## Paste import (`lib/mcp-import*.ts`)

- Uses `isValidOmpServerName()` (letters, digits, `_`, `.`, `:`, `-`, and
  single spaces, max 100 chars).
- Accepts `stdio`, `http` (`streamable-http`), and `sse` transports without
  refusal or unsupported notes (`sse` drafts emit `type: "sse"`).
- Keeps escaping literal `$` (`$$`) and leading `!` (`$!`) in resolved fields
  (`env`, `headers`, `oauth.clientSecret`) so pasted third-party configs never
  run unintended shell commands.
- Drops `pi mcp add` and `pi-help` handling; keeps `claude`, `codex`, `gemini`,
  `vscode`, `zed`, `opencode`, registry `server.json`, and install links.
