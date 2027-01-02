# The omp runtime

Omp Web runs exclusively on the `omp` RPC runtime ([ADR 0010](../adr/0010-omp-rpc-runtime.md),
[ADR 0012](../adr/0012-omp-only-runtime.md)). The HTTP, API and SSE contract stays intact while an
`omp --mode rpc` child process owns each session. `OMP_WEB_OMP_BINARY` and `OMP_WEB_OMP_AGENT_DIR`
point omp at another install. Files:
`lib/omp-rpc/wire.ts` (omp's wire types), `lib/omp-rpc/transport.ts` (the child process and its
frames), `lib/omp-rpc/omp-session.ts` (one omp session), `lib/omp-rpc/omp-wrapper.ts` (the
`SessionWrapper` shape `lib/rpc-manager.ts` registers), `lib/omp-rpc/event-projection.ts`
and `lib/omp-rpc/state-projection.ts` (omp frames and state in the web client's shapes),
`lib/omp-rpc/command-map.ts` (browser command, or refusal), `lib/omp-rpc/omp-runtime.ts` (env
overrides and `settingsAgentDir()`), `lib/omp-rpc/omp-catalog.ts` (omp's own model catalogue for
`/api/models`), `lib/settings/` (omp settings adapters), `lib/session-runtime-constants.ts`
(shared timeouts, read-only command rules, and start options), and `lib/rpc-manager.ts`.

The removed pi runtime switch (`OMP_WEB_AGENT_RUNTIME`), `resolveAgentRuntimeKind()`,
`ompRuntimeEnabled()`, `AgentSessionWrapper`, `extension-ui-host`, `builtin-extensions`,
`mcp-host`, pi subagent runtime modules, and pi settings adapters are gone. Legacy pi-only routes
(app/api/auth/* (removed, ADR 0012), app/api/models/default (removed, ADR 0012), app/api/models/enabled (removed, ADR 0012), app/api/models/refresh (removed, ADR 0012),
app/api/provider-usage/query (removed, ADR 0012), session rename/fork/auto-name, `set_tools`, `web-plugins`) answer
unconditionally with omp refusals or empty responses until T6 removes them along with their UI.

## Session interface (`lib/session-wrapper.ts`)

The registry, session routes, and event stream read sessions through `SessionWrapper`
(`runtime: "omp"`). `liveSessionManager()` and `modelRuntime()` return `undefined` because the omp
child owns the transcript on disk.

## Traps

- **A run ends on `prompt_result`, not `agent_end`.** omp emits `agent_end` once per turn, so only
  `prompt_result` becomes `prompt_done` / `prompt_error`; `agent_end` only stops the streaming mark.
- **Most extension UI methods are fire-and-forget** in omp's RPC mode (`notify`, `setStatus`,
  `setWidget`, `set_editor_text`, `setTitle`). Only `select`, `confirm`, `input` and `editor` wait
  on the host, so only those may be reported as pending (`extensionUiAwaitsAnswer`); counting a
  widget update as awaiting input leaves the session pending for its whole life.
- **omp owns the transcript and its session files.** The adapter reads their paths and never
  rewrites them, and a browser command omp has no counterpart for is refused with a 400
  rather than approximated.
- **Frames are capped and can arrive shrunk** (`MAX_RPC_FRAME_BYTES`, `rpc_frame_error`), which is
  why `wire.ts` mirrors omp's published schema instead of guessing field shapes.
- **The child must outlive one shot of stdin.** Closing stdin after a command loses the events that
  command produced; the transport keeps it open and reads until `prompt_result`.

## The page's model list is omp's own

`GET /api/models` reads omp directly: `probeOmpCatalog()` spawns a throwaway `omp --no-session`
child, asks `get_available_models` and `get_state`, and `ompModelsData()` projects the reply onto
`ModelsData`. A new session hands the composer's pick and level to the child after the handshake
(`startOmpRpcSession()` in `lib/rpc-manager.ts`). Only omp's own level names are accepted
(`ompThinkingLevel()` in `lib/omp-rpc/command-map.ts`).
