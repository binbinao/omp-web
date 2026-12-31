/**
 * The live session wrapper interface (docs/adr/0010-omp-rpc-runtime.md,
 * docs/adr/0012-omp-only-runtime.md).
 *
 * `SessionWrapper` is what the server's session registry holds for each live
 * `omp --mode rpc` child session (`lib/omp-rpc/omp-wrapper.ts`).
 */
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ServerAgentEvent } from "./agent-events";
import type { DebugWrapperSnapshot } from "./debug-types";
import type { AgentSessionLike } from "./pi-types";
import type { StartupIssue } from "./startup-issues";

export type SessionRuntimeKind = "omp";

/** One live session. */
export interface SessionWrapper {
  /** Which runtime owns the session behind this wrapper. */
  readonly runtime: SessionRuntimeKind;
  readonly sessionId: string;
  readonly sessionFile: string;
  readonly cwd: string;
  readonly streamingMessage: AgentMessage | undefined;
  readonly isStreaming: boolean;

  start(): void;
  waitUntilReady(): Promise<void>;
  isAlive(): boolean;
  isRunning(): boolean;
  isAwaitingInput(): boolean;
  waitUntilDisposed(timeoutMs: number): Promise<boolean>;
  onEvent(listener: (event: ServerAgentEvent) => void): () => void;
  onDestroy(callback: () => void): void;
  addStartupIssue(issue: StartupIssue): void;
  getDebugSnapshot(): DebugWrapperSnapshot;
  send(command: Record<string, unknown>): Promise<unknown>;
  destroy(): void;
  shutdown(): Promise<void>;

  /**
   * Always `undefined` under the omp runtime: the omp child owns the
   * transcript, so readers fall back to the session file.
   */
  liveSessionManager(): SessionManager | undefined;
  /** Always `undefined` under the omp runtime. */
  modelRuntime(): AgentSessionLike["modelRuntime"] | undefined;
}
