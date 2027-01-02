# Run the agent runtime as an omp child process

> **Note:** The dual-runtime switch (`OMP_WEB_AGENT_RUNTIME=pi`) and pi-only fallback described here are superseded by [ADR 0012](0012-omp-only-runtime.md). Omp Web now runs exclusively on the `omp` RPC runtime.

Omp Web is a fork of Pi Web whose agent runtime is Oh My Pi (omp) rather than the
pi SDK the upstream server links against in-process. This record states the decision
the fork is built on; every lib/omp-rpc/ file serves it.

## Context

Pi Web creates the agent inside its own Next.js server process: lib/rpc-manager.ts
calls createAgentSessionServices, and every session is an in-process AgentSession
from the pinned @earendil-works/pi-coding-agent build. The web app therefore shares
a process, a dependency graph, a per-session extension host and a session store with
the agent.

omp is a separate program. It owns its session store, its model catalog and its
extensions, and it exposes omp --mode rpc: newline-delimited JSON over stdin and
stdout with a documented protocol. Its packages are not part of this app's dependency
graph, and its session format is its own. Load it inside the web server, or swap the
pi packages for omp ones under the same import names, and every caller breaks: the
SDK version, the session files and the extension host all move.

## Decision

The browser contract stays exactly as it is. POST /api/agent/{id}, the state shape of
GET /api/agent/{id}, POST /api/agent/new, /lease, /running and the SSE frame format
(a data line holding one JSON object, no event name, the same 34 event types, the
same replay and heartbeat rules) are upstream's, and the adapter answers them from
omp. One function in the client changes: the parseStreamingJson import in
components/MessageView.tsx becomes a local implementation.

The server runs one omp --mode rpc child process per session, spawned with --cwd set
to the session's working directory and PI_CODING_AGENT_DIR pinned to the agent
directory this app reads. The protocol lives in lib/omp-rpc/wire.ts (types, command
table, deadlines) and lib/omp-rpc/frame-codec.ts (framing and v2 chunk reassembly),
with lib/omp-rpc/transport.ts owning the child process, request correlation, control
frames and shutdown.

- Handshake. The first frame is ready. When the child offers protocol 2 the transport
  negotiates it immediately: version 1 caps a response at 1 MiB, and a session's
  first get_messages can exceed that, which would otherwise fail as
  RPC response exceeded the transport limit.
- Results. Most commands answer with a single-field envelope ({models: [...]},
  {messages: [...]}, {text}). The transport applies the protocol table's own unwrap
  column (RPC_COMMAND_UNWRAP in lib/omp-rpc/wire.ts) so a command returns the value
  its result type names.
- Prompts. prompt and abort_and_prompt are acknowledged with {agentInvoked}, and a
  prompt finishes later in a prompt_result frame keyed by the request id, so the
  runtime owns those ids the way omp's own client does.
- Sessions. omp owns the files under <agentDir>/sessions: one jsonl per session, a
  fixed-width title slot on the first line, a session header on the second, then tree
  entries carrying id and parentId. The app reads them through its own reader;
  lib/session-reader.ts keeps its callers' contract and maps omp entries onto the
  transcript the client already renders.
- Dependencies. The eight @earendil-works/pi-* packages stay installed for the parts
  of the app that are still pi-shaped (wire types, the content model, tool and
  markdown utilities, the terminal's PowerShell probe). No code path creates an
  in-process pi session any more.
- Dark panels. Settings that need SDK-only services (MCP, plugins, skills, subagents,
   side chats, project trust) are answered by their routes with 501 and hidden from
   the UI until they are re-pointed at omp.
- Default runtime. `omp` is the default runtime when `OMP_WEB_AGENT_RUNTIME` is unset or
  anything other than `pi`; `OMP_WEB_AGENT_RUNTIME=pi` selects pi's in-process fallback.
- Model catalogue. The page's list is omp's: GET /api/models asks a throwaway
  omp --no-session child for get_available_models and get_state
  (lib/omp-rpc/omp-catalog.ts), and a new session applies the composer's pick and
  level with set_model and set_thinking_level after its handshake. pi's
  enabledModels, models.json scopes and saved default stars do not reach this runtime.

## Consequences

- omp and this app version independently. A user's omp is whatever they installed; a
  mismatch surfaces as a failed handshake with the child's stderr, not as an npm
  resolution error.
- A session's identity is a file name plus a UUIDv7. Two tabs can point at one
  session, and omp holds a process-level lease per session, so the runtime asks for
  it before it writes.
- Startup fails without a usable model: omp writes to stderr and exits 1 without a
  frame. The transport turns that into a startup error quoting the stderr tail, and
  ompStartupHint names the usual causes: No models available, a missing API key, or a
  Did you mean suggestion.
- What omp's RPC surface does not have, this app supplies: there is no permission or
  approval protocol, so tool confirmation has to be a client-side reaction to
  tool_execution_start, and file browsing stays the app's own filesystem work.

## Verification

lib/omp-rpc/transport.e2e.test.mjs runs the real omp binary against a local
OpenAI-compatible mock model in a throwaway agent directory, and asserts the
handshake, the state read, the model list, a prompt run with its prompt_result, the
assistant text in the transcript, and the session file omp wrote (title slot first,
session header second, under this app's own project-directory encoding). The test
skips when omp is not installed and never touches a real credential.
