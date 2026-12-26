# The omp runtime

pi-web's second agent runtime (ADR 0010). The HTTP, API and SSE contract is unchanged; an
`omp --mode rpc` child process owns the session behind it. `PI_WEB_AGENT_RUNTIME=omp` picks the
runtime, `PI_WEB_OMP_BINARY` and `PI_WEB_OMP_AGENT_DIR` point it at another install. Files:
`lib/omp-rpc/wire.ts` (omp's wire types), `lib/omp-rpc/transport.ts` (the child process and its
frames), `lib/omp-rpc/omp-session.ts` (one omp session), `lib/omp-rpc/omp-wrapper.ts` (the
`AgentSessionWrapper` shape `lib/rpc-manager.ts` registers), `lib/omp-rpc/event-projection.ts`
and `lib/omp-rpc/state-projection.ts` (omp frames and state in pi-web's shapes),
`lib/omp-rpc/command-map.ts` (browser command, or refusal), `lib/omp-rpc/omp-runtime.ts` (which
runtime and where), and the omp branch of `startRpcSession` in `lib/rpc-manager.ts`.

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
