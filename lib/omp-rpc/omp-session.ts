/**
 * One `omp --mode rpc` child process behind omp-web's session facade (ADR 0010).
 *
 * omp-web's browser contract is what stays fixed: `POST /api/agent/{id}` carries omp-web command
 * objects, `/api/agent/{id}/events` carries `ServerAgentEvent`s. This class is the layer between
 * those and omp: it owns the child, dispatches one browser command to one RPC call or control
 * frame, projects the answer onto the shape the page reads, and turns omp's frame stream into the
 * events the page already speaks.
 *
 * Nothing here touches the SDK: the session file, the transcript and the model all come from omp.
 */
import type { ServerAgentEvent } from '../agent-events'
import type { ExtensionUiRequest } from '../types'
// The transcript's message model is pi-ai's in both runtimes, so the partial message is named by
// that type; this is a type-only import and loads no SDK code.
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  isPromptCommand,
  planBrowserCommand,
  unsupportedCommandError,
  type BrowserCommand,
  type OmpCommandPlan,
} from './command-map'
import { OmpEventProjector, extensionUiAwaitsAnswer } from './event-projection'
import { OmpRpcError, OmpTransport, type OmpSpawn } from './transport'
import {
  projectAbortQueue,
  projectAvailableCommands,
  projectBashResult,
  projectLastAssistantText,
  projectSessionState,
  projectSessionStats,
  projectTools,
  type AgentStateResponse,
  type ExtensionStatusItem,
  type ExtensionWidgetItem,
  type PiSlashCommandInfo,
} from './state-projection'
import type { PromptResultFrame, SessionState, ThinkingLevel } from './wire'

export interface OmpSessionOptions {
  /** Working directory omp starts in; also what its session directory hash uses. */
  cwd: string
  /** An existing omp session file to continue; a fresh session starts when it is absent. */
  sessionFile?: string
  /** omp-web's own session id, kept for logs and the page's address. */
  clientSessionId?: string
  agentDir?: string
  binary?: string
  args?: string[]
  env?: Record<string, string | undefined>
  /** Applied after the handshake; omp's own default stands when absent. */
  model?: { provider: string; modelId: string }
  thinkingLevel?: ThinkingLevel
  /**
   * Ask omp for whole partial assistant messages ('full') or deltas ('delta'). omp-web patches the
   * transcript from a snapshot of the partial message, so 'full' is the default here.
   */
  messageUpdates?: 'full' | 'delta'
  readyTimeoutMs?: number
  spawnImpl?: OmpSpawn
  /** A ready transport, for tests. */
  transport?: OmpTransport
}

/** Frames the session layer reads itself instead of projecting them onto an agent event. */
const SESSION_FRAMES: ReadonlySet<string> = new Set([
  'config_update',
  'available_commands_update',
  'session_info_update',
  'command_output',
  'notice',
  'extension_error',
  'rpc_frame_error',
  'subagent_lifecycle',
  'subagent_progress',
  'subagent_event',
  'host_uri_result',
  'extension_ui_request',
])

export class OmpSession {
  /** omp-web's id for this session; omp's own sessionId is the one it reports. */
  readonly clientSessionId: string
  readonly #options: OmpSessionOptions
  readonly #transport: OmpTransport
  readonly #projector = new OmpEventProjector()
  readonly #listeners = new Set<(event: ServerAgentEvent) => void>()
  readonly #diagnostics: string[] = []
  readonly #pendingExtensionUi = new Set<string>()
  readonly #extensionStatuses = new Map<string, string>()
  readonly #extensionWidgets = new Map<string, ExtensionWidgetItem>()
  #state: SessionState | undefined
  #commands: PiSlashCommandInfo[] | undefined
  #streamingMessage: AgentMessage | null = null
  #streaming = false
  #sessionFile: string | undefined
  #sessionId: string
  #sessionName: string | undefined
  #autoRetryEnabled = false
  #activeMs = 0
  #runStartedAt: number | undefined
  #runSeq = 0
  readonly #inFlightRuns = new Set<string>()
  #pendingSettled: { aborted: boolean } | null = null
  #bashRunning = false
  #closing = false

  constructor(options: OmpSessionOptions) {
    this.#options = options
    this.clientSessionId = options.clientSessionId ?? ''
    this.#sessionId = this.clientSessionId
    this.#sessionFile = options.sessionFile
    this.#transport = options.transport ?? new OmpTransport({
      cwd: options.cwd,
      ...(options.binary ? { binary: options.binary } : {}),
      ...(options.agentDir ? { agentDir: options.agentDir } : {}),
      ...(options.args ? { args: options.args } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.readyTimeoutMs ? { readyTimeoutMs: options.readyTimeoutMs } : {}),
      ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
    })
    this.#transport.on('frame', (frame: Record<string, unknown>) => this.#handleFrame(frame))
    this.#transport.on('exit', (info: { code: number | null; signal: string | null; stderr: string }) => {
      this.#streaming = false
      this.#streamingMessage = null
      this.#bashRunning = false
      this.#pendingSettled = null
      this.#inFlightRuns.clear()
      this.#pendingExtensionUi.clear()
      if (this.#state) {
        this.#state = {
          ...this.#state,
          isStreaming: false,
          isCompacting: false,
          hasPendingAsyncWork: false,
          isSettled: true,
        }
      }
      this.#note('omp exited (' + (info.signal ?? info.code ?? 'unknown') + ')' + (info.stderr ? ': ' + info.stderr : ''))
      if (!this.#closing) {
        this.#emitEvent({ type: 'session_ended', sessionId: this.sessionId } as ServerAgentEvent)
      }
    })
    this.#transport.on('spawn_error', (error: Error) => this.#note('omp could not be started: ' + error.message))
  }

  // -- identity and liveness -------------------------------------------------

  get pid(): number | undefined {
    return this.#transport.pid
  }

  get sessionId(): string {
    return this.#state?.sessionId ?? this.#sessionId
  }

  /** The session file omp reports, which is what the page shows and reopens. */
  get sessionFile(): string | undefined {
    return this.#state?.sessionFile ?? this.#sessionFile
  }

  get sessionName(): string | undefined {
    return this.#state?.sessionName ?? this.#sessionName
  }

  get running(): boolean {
    // A turn in progress, not "the child exists": the transport stays alive for
    // the whole session, and a permanently-true flag would leave the page's
    // state (composer, Process details) stuck after every refresh.
    const state = this.#state;
    if (state) return state.isStreaming === true || state.hasPendingAsyncWork === true || state.isCompacting === true;
    return false;
  }

  /** What the page calls a live session: the child exists, whatever runs. */
  isAlive(): boolean {
    return this.#transport.running && !this.#closing
  }

  /** Whether a run is streaming right now. */
  isStreaming(): boolean {
    return this.#streaming
  }

  /** Number of accepted prompt runs still awaiting their terminal `prompt_result`. */
  activeRunCount(): number {
    return this.#inFlightRuns.size
  }

  isPromptRunning(): boolean {
    return this.#inFlightRuns.size > 0 || this.#streaming
  }

  /** The partial assistant message the transcript is patching, or null. */
  streamingMessage(): AgentMessage | null {
    return this.#streamingMessage
  }

  /** omp's last snapshot, kept so a page can read state without a round trip. */
  state(): SessionState | undefined {
    return this.#state
  }

  /** The slash-command catalog omp pushed at startup, projected for the page. */
  commands(): PiSlashCommandInfo[] {
    return this.#commands ?? []
  }

  /** The ids of extension UI requests the page still has to answer. */
  pendingExtensionUiIds(): string[] {
    return Array.from(this.#pendingExtensionUi)
  }

  stderrText(): string {
    return this.#transport.stderrText()
  }

  /** Whatever the session could not turn into an event (see the notes in `#handleFrame`). */
  diagnostics(): string[] {
    return this.#diagnostics.slice()
  }

  onEvent(listener: (event: ServerAgentEvent) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  // -- lifecycle -------------------------------------------------------------

  /** Handshake, then the switches the page needs, then one state read. */
  async start(): Promise<void> {
    await this.#transport.start()
    // omp sends deltas unless asked for whole partials; omp-web patches from a message snapshot.
    await this.#rpc('set_event_filter', { events: null, messageUpdates: this.#options.messageUpdates ?? 'full' })
    if (this.#options.sessionFile) {
      await this.#rpc('switch_session', { sessionPath: this.#options.sessionFile })
    }
    if (this.#options.model) {
      await this.#rpc('set_model', { provider: this.#options.model.provider, modelId: this.#options.model.modelId })
    }
    if (this.#options.thinkingLevel) {
      await this.#rpc('set_thinking_level', { level: this.#options.thinkingLevel })
    }
    await this.#refreshState()
  }

  /** End the child; the page's stream ends with it. */
  async destroy(graceMs = 3_000): Promise<void> {
    this.#closing = true
    this.#pendingExtensionUi.clear()
    await this.#transport.close(graceMs)
  }

  // -- the browser command boundary -----------------------------------------

  /**
   * One `POST /api/agent/{id}` command. The answer is omp-web's: an omp result as it is, a
   * projection where the shapes differ, and omp-web's own refusal for a command omp has no
   * counterpart for.
   */
  async send(command: BrowserCommand): Promise<unknown> {
    const type = typeof command?.type === 'string' ? command.type : ''
    const plan = planBrowserCommand(command)
    if (plan.kind === 'unsupported') throw unsupportedCommandError(type)
    if (plan.kind === 'control') {
      this.#transport.writeControl(plan.frame)
      const id = typeof plan.frame.id === 'string' ? plan.frame.id : undefined
      if (id) this.#pendingExtensionUi.delete(id)
      return { ok: true }
    }
    if (isPromptCommand(plan)) return this.#sendRun(plan as Extract<OmpCommandPlan, { kind: 'rpc' }>)
    const isBash = plan.command === 'bash'
    if (isBash) this.#bashRunning = true
    try {
      const result = await this.#rpc(plan.command, plan.params)
      if (plan.command === 'fork') {
        const cancelled = Boolean((result as { cancelled?: boolean } | null | undefined)?.cancelled)
        if (cancelled) return { cancelled: true }
        const state = await this.#refreshState()
        return { cancelled: false, newSessionId: state.sessionId || this.sessionId }
      }
      return this.#projectResult(plan, result)
    } finally {
      if (isBash) this.#bashRunning = false
    }
  }

  /**
   * A prompt, steer or follow-up: the ack goes back at once, because the run outlives it. omp
   * reports the run's outcome later in a `prompt_result` frame keyed by this request id.
   */
  async #sendRun(plan: Extract<OmpCommandPlan, { kind: 'rpc' }>): Promise<Record<string, unknown>> {
    const id = 'web-run-' + ++this.#runSeq
    let ack: { agentInvoked?: boolean } | undefined
    let steered = false
    try {
      ack = (await this.#rpc(plan.command, plan.params, { id })) as { agentInvoked?: boolean } | undefined
    } catch (error) {
      // A prompt sent while the child still finishes its turn (its own
      // post-stream work): omp answers "already processing" and the message
      // would be lost. Its sanctioned queueing verb is steer, so retry there.
      if (plan.command === 'prompt' && error instanceof OmpRpcError && /already processing|currently processing/i.test(error.message)) {
        await this.#rpc('steer', plan.params, { id })
        steered = true
      } else {
        throw error
      }
    }
    if (steered) {
      // steer returns undefined and emits no prompt_result frame; tell the wrapper and page it was queued.
      return { queued: true }
    }
    if (ack && ack.agentInvoked === false) {
      // The prompt was answered locally (a slash command, say) and no prompt_result follows.
      // Only end the turn if no other run is currently active.
      if (this.#inFlightRuns.size === 0 && !this.#streaming) {
        this.#emitRunOutcome('completed')
      }
      return { ...ack }
    }
    this.#inFlightRuns.add(id)
    void this.#settleRun(id)
    return { ...(ack ?? { agentInvoked: true }) }
  }

  /** Waits out one run and turns its `prompt_result` into the events the page ends a turn with. */
  async #settleRun(id: string): Promise<void> {
    try {
      const result: PromptResultFrame = await this.#transport.awaitPromptResult(id, 0)
      this.#inFlightRuns.delete(id)
      const deferSettled = result.status !== 'error' && result.sessionSettled === false
      if (deferSettled) {
        this.#pendingSettled = { aborted: result.status === 'aborted' }
      } else {
        this.#pendingSettled = null
      }
      this.#emitRunOutcome(
        result.status,
        typeof result.error?.message === 'string' ? result.error.message : undefined,
        !deferSettled,
      )
    } catch (error) {
      this.#inFlightRuns.delete(id)
      this.#pendingSettled = null
      // The child died before it could answer: a run that cannot settle any other way.
      const message = (error as Error).message
      this.#note(message)
      this.#emitRunOutcome('error', message)
    }
  }

  #emitRunOutcome(status: 'completed' | 'aborted' | 'error', errorMessage?: string, includeSettled = true): void {
    this.#streaming = false
    this.#streamingMessage = null
    if (this.#runStartedAt !== undefined) {
      this.#activeMs += Date.now() - this.#runStartedAt
      this.#runStartedAt = undefined
    }
    for (const event of this.#projector.projectRunOutcome(status, errorMessage)) {
      if (!includeSettled && event.type === 'agent_settled') continue
      this.#emitEvent(event)
    }
  }

  /** omp's answer, projected onto what the page reads for this command. */
  #projectResult(plan: Extract<OmpCommandPlan, { kind: 'rpc' }>, result: unknown): unknown {
    switch (plan.projection) {
      case 'session-state': {
        const state = this.#cacheState(result as SessionState)
        return this.#projectState(state)
      }
      case 'session-stats': {
        return projectSessionStats(result as Parameters<typeof projectSessionStats>[0], {
          ...(this.sessionName ? { sessionName: this.sessionName } : {}),
          totalActiveMs: this.#activeMs,
        })
      }
      case 'commands': {
        const projected = projectAvailableCommands(result as Parameters<typeof projectAvailableCommands>[0])
        this.#commands = projected.commands
        return projected
      }
      case 'last-assistant-text':
        return projectLastAssistantText(result)
      case 'abort-queue':
        return projectAbortQueue(result as { steering?: string[]; followUp?: string[] } | null)
      case 'get-tools': {
        const state = this.#cacheState(result as SessionState)
        return projectTools(state)
      }
      default:
        return plan.command === 'bash' ? projectBashResult(result as Parameters<typeof projectBashResult>[0]) : result
    }
  }

  /** `get_state`, cached and projected the way the page reads it. */
  async readAgentState(): Promise<AgentStateResponse> {
    return this.#projectState(await this.#refreshState())
  }

  async #refreshState(): Promise<SessionState> {
    const state = this.#cacheState(await this.#rpc('get_state') as SessionState)
    return state
  }

  #cacheState(state: SessionState): SessionState {
    this.#state = state
    if (state.sessionId) this.#sessionId = state.sessionId
    if (state.sessionFile) this.#sessionFile = state.sessionFile
    if (state.sessionName) this.#sessionName = state.sessionName
    return state
  }

  /** Extras omp keeps outside its snapshot: extension displays and the run clock. */
  #projectState(state: SessionState): AgentStateResponse {
    return projectSessionState(state, {
      autoRetryEnabled: this.#autoRetryEnabled,
      isPromptRunning: this.#inFlightRuns.size > 0 || state.isStreaming === true,
      isBashRunning: this.#bashRunning,
      totalActiveMs: this.#activeMs,
      extensionStatuses: Array.from(this.#extensionStatuses, ([key, text]): ExtensionStatusItem => ({ key, text })),
      extensionWidgets: Array.from(this.#extensionWidgets.values()),
    })
  }

  /**
   * One inbound frame. Agent events go to the projector; the frames the projector has no event
   * for are read here, and anything neither side claims is recorded as a diagnostic instead of
   * being invented into an event.
   */
  #handleFrame(frame: Record<string, unknown>): void {
    const type = typeof frame.type === 'string' ? frame.type : ''
    if (type === 'extension_ui_request') {
      this.#handleExtensionUi(frame)
      return
    }
    if (type === 'session_settled') {
      this.#streaming = false
      this.#streamingMessage = null
      if (this.#state) {
        this.#state = { ...this.#state, isStreaming: false, hasPendingAsyncWork: false, isSettled: true }
      }
      if (this.#pendingSettled) {
        const { aborted } = this.#pendingSettled
        this.#pendingSettled = null
        this.#emitEvent({ type: 'agent_settled', aborted } as unknown as ServerAgentEvent)
      }
      return
    }
    if (SESSION_FRAMES.has(type)) {
      this.#note('dropped frame ' + type)
      return
    }
    const events = this.#projector.projectAgentEvent(frame)
    for (const event of events) this.#emitEvent(event)
    this.#trackRun(type, frame)
  }

  /** Stream position and the partial message, which the page patches from. */
  #trackRun(type: string, frame: Record<string, unknown>): void {
    if (type === 'agent_start') {
      this.#streaming = true
      this.#runStartedAt = Date.now()
      return
    }
    if (type === 'message_start') {
      this.#streaming = true
      return
    }
    if (type === 'message_update') {
      this.#streaming = true
      // The wire carries the same message shape pi-ai defines, which is what lib/normalize.ts and
      // the transcript read; it arrives untyped from the frame, so it is named here.
      if (frame.message !== undefined) this.#streamingMessage = frame.message as AgentMessage
      return
    }
    if (type === 'message_end') {
      this.#streamingMessage = null
      return
    }
    if (type === 'agent_end') {
      // The run itself settles on its `prompt_result`; this only stops the streaming mark, so
      // the turn cannot end twice.
      this.#streaming = false
    }
  }

  /** An extension UI request: tracked while the page answers it, or withdrawn by omp. */
  #handleExtensionUi(frame: Record<string, unknown>): void {
    const closed = this.#projector.projectExtensionUiCancel(frame)
    if (closed) {
      if (typeof frame.id === 'string') this.#pendingExtensionUi.delete(frame.id)
      this.#emitEvent(closed)
      return
    }
    const request: ExtensionUiRequest | null = this.#projector.projectExtensionUiRequest(frame)
    if (!request) {
      // A method the page has no card for. Answer it as cancelled so omp's extension is not left
      // waiting forever; the diagnostic keeps the gap visible.
      const id = typeof frame.id === 'string' ? frame.id : undefined
      if (id) {
        this.#note('no card for extension UI method ' + String(frame.method))
        this.#transport.writeControl({ type: 'extension_ui_response', id, cancelled: true })
      }
      return
    }
    // Only a dialog waits on the page: omp's display methods are fire-and-forget, so they must
    // not sit in the pending set or they would be reported as awaiting input forever.
    if (extensionUiAwaitsAnswer(request.method)) this.#pendingExtensionUi.add(request.id)
    this.#trackExtensionDisplay(request)
    this.#emitEvent(request as unknown as ServerAgentEvent)
  }

  /** Status and widget requests are display state the page reads back from `get_state`. */
  #trackExtensionDisplay(request: ExtensionUiRequest): void {
    if (request.method === 'setStatus') {
      if (request.statusText === undefined) {
        this.#extensionStatuses.delete(request.statusKey)
      } else {
        this.#extensionStatuses.set(request.statusKey, request.statusText)
      }
      return
    }
    if (request.method === 'setWidget') {
      if (request.widgetLines === undefined) {
        this.#extensionWidgets.delete(request.widgetKey)
      } else {
        this.#extensionWidgets.set(request.widgetKey, {
          key: request.widgetKey,
          lines: request.widgetLines,
          placement: request.widgetPlacement ?? 'aboveEditor',
        })
      }
    }
  }

  #emitEvent(event: ServerAgentEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event)
      } catch (error) {
        this.#note('an event listener failed: ' + (error as Error).message)
      }
    }
  }

  #note(text: string): void {
    this.#diagnostics.push(text)
    if (this.#diagnostics.length > 200) this.#diagnostics.shift()
  }

  /**
   * One RPC call. The command name comes from a data table, so the generic parameter of
   * `OmpTransport.send` cannot be inferred from it; the transport is the only thing that knows
   * which commands exist, and it rejects a name omp does not answer.
   */
  async #rpc(command: string, params?: Record<string, unknown>, options?: { id?: string }): Promise<unknown> {
    const send = this.#transport.send as unknown as (
      command: string,
      params?: Record<string, unknown>,
      options?: { id?: string },
    ) => Promise<unknown>
    return send.call(this.#transport, command, params, options)
  }
}
