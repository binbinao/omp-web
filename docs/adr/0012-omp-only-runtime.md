# Omp-only runtime

Omp Web runs exclusively on the `omp` RPC runtime. The `pi` runtime switch (`OMP_WEB_AGENT_RUNTIME`), the in-process `pi` session branch, and `pi`-only UI controls, routes, and settings adapters are removed. This supersedes the dual-runtime parts of ADR 0010.

## Context

When Omp Web adopted `omp` as its default runtime (ADR 0010), it kept an in-process `pi` fallback behind `OMP_WEB_AGENT_RUNTIME=pi`. Keeping both runtimes caused drift:

- Brand metadata still rendered `pi v<NEXT_PUBLIC_PI_VERSION>` even when running `omp`.
- MCP settings, add flows, and copy still referenced `.pi/mcp.json`, pi's `trust.json` store, `pi mcp add`, and "Pi refuses this entry".
- Update checks still queried the upstream npm package.
- Unused `pi`-only features (fork, rename, auto-name, side chats, tool presets / Chat only, hidden General settings sections, pi-only model/auth/skills/plugins/agents editors) remained wired across the codebase and tests.

At the same time, several `omp` paths still reuse internal non-runtime helpers and types from `@earendil-works/*` packages (`loadPiSdkInternals` for MCP validation/OAuth/test, `parseStreamingJson`, `SessionManager` title-slot reading, `getPowerShellConfig`, `withFileMutationQueue`, `parseFrontmatter`, HTML export, and type imports).

## Decision

1. **Delete the `pi` runtime**: Remove `OMP_WEB_AGENT_RUNTIME`, `resolveAgentRuntimeKind()`, `ompRuntimeEnabled()`, the `AgentSessionWrapper` execution branch, `extension-ui-host`, `builtin-extensions` (moving operator MCP disable helpers into MCP lib), `mcp-host`, `subagent-*` pi runtime, `side-session` runtime (keeping history read helpers), pi-only routes, and pi settings adapters.
2. **Keep `@earendil-works/*` as internal utility/type dependencies for now**: Do not rewrite MCP validation/OAuth/test, HTML export, title-slot parsing, PowerShell detection, or type definitions in this change. Drop a package only if zero imports remain and `lib/pi-packages.test.mjs` stays consistent. Complete removal of `@earendil-works/*` is deferred as future work.
3. **Align settings panels with `omp` source**:
   - MCP manages both global `<agentDir>/mcp.json` and project `<cwd>/.omp/mcp.json` (with `.mcp.json` variants read-only), uses `omp`'s server-name and transport rules (`stdio`, `http`, `sse`), and toggles servers via `disabledServers`/`enabledServers`. Pi's `trust.json` UI, raw pi syntax toggle, and Code mode controls are removed.
   - Models uses the read-only `OmpModelsNotice`, referencing `models.yml` under `resolveOmpAgentDir()`.
   - Skills, Plugins, and Agents use their existing `Omp*Panel` components with `.omp` path hints.
4. **Remove unsupported UI and routes**: Side chats, fork, rename, auto-name, `/clone`, `/side`, `/reload`, tool presets / Chat only, and the General settings sections previously hidden under `omp` are removed.
5. **Version & defaults**: Display `omp`'s version from `/api/omp/status` (hidden when unavailable). New default folders live under `~/omp-cwd` (`~/omp-cwd/starter`); existing `~/pi-cwd` folders continue opening normally as ordinary directories.

## Consequences

- Every user-visible panel, error, notification, and route reflects `omp` directly with no dead dual-runtime branches.
- Existing `OMP_WEB_*` environment variables, `bin/omp-web.js`, Basic Auth username `pi`, and the extension API compatibility contract remain unchanged for compatibility.
- E2E tests and tests covering only `omp`-spawned behavior require an installed `omp` binary; pi-only unit/integration tests are deleted.
- Future work: replace the remaining internal `@earendil-works/*` library calls (MCP internals, HTML export, `SessionManager` title-slot reader, `parseStreamingJson`, PowerShell probe, file mutation queue, frontmatter parser, and type definitions) so those packages can be removed from `package.json`.
