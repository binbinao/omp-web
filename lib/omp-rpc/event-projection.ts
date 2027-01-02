import type { ServerAgentEvent } from '../agent-events'
import type { ExtensionUiRequest } from '../types'

/**
 * Turns omp RPC frames into the events omp-web's session layer already speaks
 * (`lib/agent-events.ts`), so `toClientAgentEvent()` and the browser's SSE contract stay
 * untouched (ADR 0010). One projector instance belongs to one omp child process, because
 * omp's compaction frames say why a compaction ended but not which kind it was.
 */
export interface OmpRpcFrame {
  type?: unknown
  [key: string]: unknown
}

const PASSTHROUGH_AGENT_EVENTS = new Set<string>([
  'agent_start',
  'turn_start',
  'turn_end',
  'message_start',
  'message_update',
  'message_end',
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'auto_retry_start',
  'auto_retry_end',
  'model_changed',
])

/** omp events omp-web has no use for, kept as data so the gap stays inspectable. */
export const OMP_DROPPED_AGENT_EVENTS: readonly { type: string; reason: string }[] = [
  { type: 'tool_stream_update', reason: 'omp-only progress channel; tool_execution_update already carries the partial result' },
  { type: 'notice', reason: 'omp-web renders notices from message_end.transcriptNotices, which omp never sets' },
  { type: 'todo_reminder', reason: 'the todo list is read from get_state().todoPhases' },
  { type: 'todo_auto_clear', reason: 'the todo list is read from get_state().todoPhases' },
  { type: 'irc_message', reason: 'no omp-web event' },
  { type: 'ttsr_triggered', reason: 'no omp-web event' },
  { type: 'cache_warming_start', reason: 'no omp-web event' },
  { type: 'cache_warming_end', reason: 'no omp-web event' },
  { type: 'retry_fallback_applied', reason: 'no omp-web event' },
  { type: 'retry_fallback_succeeded', reason: 'no omp-web event' },
  { type: 'goal_updated', reason: 'no omp-web event; the goal is read from get_state().goal' },
  { type: 'config_warnings_changed', reason: 'no omp-web event' },
  { type: 'advisor_cost_changed', reason: 'no omp-web event' },
  { type: 'advisor_yielded', reason: 'no omp-web event' },
  { type: 'session_settled', reason: 'the prompt_result frame already yields agent_settled and prompt_done' },
]

export type OmpCompactionReason = 'manual' | 'threshold' | 'overflow'
export type OmpRunStatus = 'completed' | 'aborted' | 'error'

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function compactionReason(value: unknown): OmpCompactionReason {
  return value === 'manual' || value === 'overflow' ? value : 'threshold'
}

export class OmpEventProjector {
  #compactionReason: OmpCompactionReason = 'threshold'

  /** What one omp session event becomes on omp-web's event stream (nothing for a dropped type). */
  projectAgentEvent(raw: OmpRpcFrame): ServerAgentEvent[] {
    const type = typeof raw.type === 'string' ? raw.type : ''
    if (PASSTHROUGH_AGENT_EVENTS.has(type)) return [raw as unknown as ServerAgentEvent]
    switch (type) {
      case 'agent_end':
        return [{
          type: 'agent_end',
          messages: Array.isArray(raw.messages) ? raw.messages : [],
          willRetry: false,
        } as unknown as ServerAgentEvent]
      case 'auto_compaction_start':
      case 'manual_compaction_start':
        this.#compactionReason = type === 'manual_compaction_start' ? 'manual' : compactionReason(raw.reason)
        return [{ type: 'compaction_start', reason: this.#compactionReason } as unknown as ServerAgentEvent]
      case 'auto_compaction_end':
      case 'manual_compaction_end':
        return [{
          type: 'compaction_end',
          reason: this.#compactionReason,
          result: raw.result,
          aborted: raw.aborted === true,
          willRetry: raw.willRetry === true,
          ...(typeof raw.errorMessage === 'string' ? { errorMessage: raw.errorMessage } : {}),
        } as unknown as ServerAgentEvent]
      case 'thinking_level_changed':
        return [{
          type: 'thinking_level_changed',
          level: typeof raw.thinkingLevel === 'string' ? raw.thinkingLevel : 'off',
        } as unknown as ServerAgentEvent]
      case 'queue_update':
        return [{
          type: 'queue_update',
          steering: asStringArray(raw.steering),
          followUp: asStringArray(raw.followUp),
        } as unknown as ServerAgentEvent]
      case 'session_info_update':
        return [{
          type: 'session_info_changed',
          name: typeof raw.title === 'string' ? raw.title : undefined,
        } as unknown as ServerAgentEvent]
      default:
        return []
    }
  }

  /** What a prompt's outcome becomes; the prompt_result frame drives every one of them. */
  projectRunOutcome(status: OmpRunStatus, errorMessage?: string): ServerAgentEvent[] {
    if (status === 'error') {
      // omp-web's own runtime reports a failed run as prompt_error and prompt_done (see
      // lib/rpc-manager-shutdown.test.mjs); without the second event the composer stays busy.
      return [
        { type: 'prompt_error', errorMessage: errorMessage ?? 'The run failed' } as unknown as ServerAgentEvent,
        { type: 'prompt_done' } as unknown as ServerAgentEvent,
      ]
    }
    const aborted = status === 'aborted'
    return [
      { type: 'agent_settled', aborted } as unknown as ServerAgentEvent,
      { type: 'prompt_done', ...(aborted ? { aborted: true } : {}) } as unknown as ServerAgentEvent,
    ]
  }

  /** An extension UI request in omp-web's shape; null when the page has no card for it. */
  projectExtensionUiRequest(raw: OmpRpcFrame): ExtensionUiRequest | null {
    if (raw.type !== 'extension_ui_request' || typeof raw.id !== 'string' || typeof raw.method !== 'string') return null
    const id = raw.id
    const text = (key: string): string | undefined => (typeof raw[key] === 'string' ? (raw[key] as string) : undefined)
    const present = (key: string): Record<string, unknown> => (typeof raw[key] === 'string' ? { [key]: raw[key] } : {})
    const numeric = (key: string): Record<string, unknown> => (typeof raw[key] === 'number' ? { [key]: raw[key] } : {})
    switch (raw.method) {
      case 'select':
        return {
          type: 'extension_ui_request',
          id,
          method: 'select',
          title: text('title') ?? '',
          options: asStringArray(raw.options),
          ...numeric('timeout'),
          ...numeric('expiresAt'),
        }
      case 'confirm':
        return {
          type: 'extension_ui_request',
          id,
          method: 'confirm',
          title: text('title') ?? '',
          message: text('message') ?? '',
          ...numeric('timeout'),
          ...numeric('expiresAt'),
        }
      case 'input':
        return {
          type: 'extension_ui_request',
          id,
          method: 'input',
          title: text('title') ?? '',
          ...present('placeholder'),
          ...numeric('timeout'),
          ...numeric('expiresAt'),
        }
      case 'editor':
        return {
          type: 'extension_ui_request',
          id,
          method: 'editor',
          title: text('title') ?? '',
          ...present('prefill'),
          ...numeric('timeout'),
          ...numeric('expiresAt'),
        }
      case 'notify':
        return {
          type: 'extension_ui_request',
          id,
          method: 'notify',
          message: text('message') ?? '',
          ...(raw.notifyType === 'info' || raw.notifyType === 'warning' || raw.notifyType === 'error'
            ? { notifyType: raw.notifyType }
            : {}),
        }
      case 'setStatus':
        return {
          type: 'extension_ui_request',
          id,
          method: 'setStatus',
          statusKey: text('statusKey') ?? '',
          ...present('statusText'),
        }
      case 'setWidget':
        return {
          type: 'extension_ui_request',
          id,
          method: 'setWidget',
          widgetKey: text('widgetKey') ?? '',
          ...(Array.isArray(raw.widgetLines) ? { widgetLines: asStringArray(raw.widgetLines) } : {}),
          ...(raw.widgetPlacement === 'aboveEditor' || raw.widgetPlacement === 'belowEditor'
            ? { widgetPlacement: raw.widgetPlacement }
            : {}),
        }
      case 'set_editor_text':
        return { type: 'extension_ui_request', id, method: 'set_editor_text', text: text('text') ?? '' }
      default:
        return null
    }
  }

  /** omp `cancel` withdraws a pending request; omp-web's page closes that card. */
  projectExtensionUiCancel(raw: OmpRpcFrame): ServerAgentEvent | null {
    if (raw.type !== 'extension_ui_request' || raw.method !== 'cancel' || typeof raw.id !== 'string') return null
    return { type: 'extension_ui_closed', id: raw.id } as unknown as ServerAgentEvent
  }
}

/**
 * The extension UI methods whose extension call awaits the host's answer: omp's RPC mode builds
 * `select`, `confirm`, `input` and `editor` on a pending-request map (`requestRpcDialog`). The rest
 * (`notify`, `setStatus`, `setWidget`, `set_editor_text`, `setTitle`) are fire-and-forget there —
 * "no response needed" — so nothing will ever answer them. A card that counted them as waiting on
 * the page would stay pending for the life of the session.
 */
export function extensionUiAwaitsAnswer(method: string): boolean {
  return method === 'select' || method === 'confirm' || method === 'input' || method === 'editor'
}
