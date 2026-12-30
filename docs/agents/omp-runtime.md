# The omp runtime

pi-web's second agent runtime (ADR 0010). The HTTP, API and SSE contract is unchanged; an
`omp --mode rpc` child process owns the session behind it. `omp` is the default runtime;
`PI_WEB_AGENT_RUNTIME=pi` falls back to pi's in-process runtime, while `PI_WEB_OMP_BINARY`
and `PI_WEB_OMP_AGENT_DIR` point omp at another install. Files:
`lib/omp-rpc/wire.ts` (omp's wire types), `lib/omp-rpc/transport.ts` (the child process and its
frames), `lib/omp-rpc/omp-session.ts` (one omp session), `lib/omp-rpc/omp-wrapper.ts` (the
shared `SessionWrapper` shape `lib/rpc-manager.ts` registers), `lib/omp-rpc/event-projection.ts`
and `lib/omp-rpc/state-projection.ts` (omp frames and state in pi-web's shapes),
`lib/omp-rpc/command-map.ts` (browser command, or refusal), `lib/omp-rpc/omp-runtime.ts` (which
runtime and where), `lib/omp-rpc/omp-catalog.ts` (omp's own model catalogue for `/api/models`),
`lib/settings/` (the one selector and pi/omp adapters for settings resources, `/api/models` and
`/api/project-trust`), and the omp branch of `startRpcSession` in `lib/rpc-manager.ts`. The
remaining direct `ompRuntimeEnabled()` callers are session policy (rename / fork / auto-name /
`set_tools`), MCP (its own file scope), `web-plugins` (pi session cards), and the pi-only
`app/api/auth/*`, `app/api/models/default`, `app/api/models/enabled`, `app/api/models/refresh` and
`app/api/provider-usage/query` routes (guarded with a 409 `omp-runtime` refusal via
`ompRuntimeRefusal()` in `lib/settings/http.ts`).

## Session interface (`lib/session-wrapper.ts`)

The registry, the session routes and the event stream read sessions through the shared
`SessionWrapper` interface: identity, lifecycle, events, `send()`, `getDebugSnapshot()` and the
two read capabilities `liveSessionManager()` / `modelRuntime()`. The omp wrapper answers both
capabilities with `undefined` (its child owns the transcript), so readers fall back to the session
file instead of branching on `PI_WEB_AGENT_RUNTIME`. The pi-only surface — the pi SDK session
(`agentSession`), the extension UI host, extension binding, the idle timer, tool selection and the
MCP debug snapshot — is `PiSessionWrapper`, implemented only by `AgentSessionWrapper` and reached
through `piSession(wrapper)` (by the wrapper's `runtime` discriminant; a pre-hot-reload wrapper
without one is recognized by its old `inner` field and adapted). The omp wrapper implements
`SessionWrapper` directly; it keeps no no-op copies of pi-only members.

## Traps

- **A run ends on `prompt_result`, not `agent_end`.** omp emits `agent_end` once per turn, so only
  `prompt_result` becomes `prompt_done` / `prompt_error`; `agent_end` only stops the streaming mark.
- **Most extension UI methods are fire-and-forget** in omp's RPC mode (`notify`, `setStatus`,
  `setWidget`, `set_editor_text`, `setTitle`). Only `select`, `confirm`, `input` and `editor` wait
  on the host, so only those may be reported as pending (`extensionUiAwaitsAnswer`); counting a
  widget update as awaiting input leaves the session pending for its whole life.
- **omp owns the transcript and its session files.** The adapter reads their paths and never
  rewrites them, and a browser command omp has no counterpart for is refused with pi-web's own 400
  rather than approximated.
- **Frames are capped and can arrive shrunk** (`MAX_RPC_FRAME_BYTES`, `rpc_frame_error`), which is
  why `wire.ts` mirrors omp's published schema instead of guessing field shapes.
- **The child must outlive one shot of stdin.** Closing stdin after a command loses the events that
  command produced; the transport keeps it open and reads until `prompt_result`.

## The page's model list is omp's own

`GET /api/models` reads omp rather than pi's settings under this runtime: `probeOmpCatalog()`
spawns a throwaway `omp --no-session` child (so the probe leaves no session file behind), asks
`get_available_models` and `get_state`, and `ompModelsData()` projects the reply onto pi-web's
`ModelsData`: omp's selectable models, omp's current model as the default, and each model's own
efforts as its thinking levels. A new session hands the composer's pick and level to the child
after the handshake (`startOmpRpcSession()` in `lib/rpc-manager.ts`), so the session runs the model
the page showed. Only omp's own level names are accepted (`ompThinkingLevel()` in
`lib/omp-rpc/command-map.ts`): an unknown level is pi-web's 400, not omp's generic failure.

Settings is re-pointed at omp panel by panel: MCP reads and writes omp's
global `mcp.json` in the omp agent directory (`settingsAgentDir()` in
`lib/omp-rpc/omp-runtime.ts`, formerly `mcpConfigAgentDir()`), lists no project
file and no Code mode (`readMcpOverview()`'s omp branch,
docs/agents/mcp-settings.md). Plugins, Sub-agents and Skills went the same way, and project trust is gone
under omp: `/api/project-trust` reports always-trusted with nothing listed,
and refuses to write decisions — omp has no trust concept
(docs/agents/settings-ui.md, "Plugins, subagents and skills under the omp
runtime"). The session facade's `running` means a turn in progress (streaming,
pending async work or compaction), never "the child process exists", so a
page refresh does not leave the composer stuck; a prompt that hits the child
mid-turn is retried as `steer`, omp's queued-message verb, instead of failing
with a lost message. The session list carries a `runtime` marker and the
sidebar hides Rename and Fork under omp, whose routes refuse both.
The last pi-only settings — steering/follow-up queue modes,
notices, the built-in tool switches, the HTTP proxy and the models.json
editor — now hide their sections under omp (their GETs carry `runtime:
"omp"` markers, their PUTs refuse with 409), and the Models section shows
omp's own models read-only. Nothing in Settings reads or writes pi's files
under omp.
