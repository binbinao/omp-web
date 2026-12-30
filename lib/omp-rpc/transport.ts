/**
 * The omp RPC child: spawn, handshake, request/response pairing, control frames.
 *
 * omp answers what it can answer at once and defers the rest: a `prompt` response
 * arrives long before its `prompt_result`, background commands are answered out of
 * turn order, and control frames (extension UI, host tools) arrive uninvited on the
 * same stream. So every request is matched by `id`, never by turn order, and every
 * frame that is not a response is delivered as an event.
 */

import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";

import { RpcFrameStream, encodeCommandFrame } from "./frame-codec";
import { RPC_COMMAND_TIMEOUTS, unwrapCommandResult } from "./wire";
import type {
  ExtensionUiResponse,
  PromptResultFrame,
  ReadyFrame,
  RpcCommandName,
  RpcCommandParams,
  RpcCommandResult,
  RpcHostReply,
} from "./wire";
import { ompAgentDirOverride, resolveOmpAgentDir, resolveOmpBinary } from "./paths";
import { ompMissingHint } from "./omp-check";
import type { OmpPathEnv } from "./paths";

/** A frame that came off the wire: a JSON object with at least a `type`. */
type OmpRpcFrame = { type: string; id?: string; [key: string]: unknown };

/** Commands without a documented deadline get this one. */
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const DEFAULT_READY_TIMEOUT_MS = 30_000;
const DEFAULT_STDERR_LIMIT_BYTES = 64 * 1024;

/** The subset of a spawned child this transport touches, so tests can fake one. */
export interface OmpChild {
  readonly pid?: number;
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type OmpSpawn = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => OmpChild;

const defaultSpawn: OmpSpawn = (command, args, options) =>
  spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });

export type OmpRpcErrorKind = "startup" | "response" | "timeout" | "exit" | "protocol";

/** Every failure this transport raises, tagged so the API layer can pick a status. */
export class OmpRpcError extends Error {
  readonly kind: OmpRpcErrorKind;
  readonly command?: string;
  readonly code?: string;
  readonly detail?: string;

  constructor(kind: OmpRpcErrorKind, message: string, extra: { command?: string; code?: string; detail?: string } = {}) {
    super(extra.detail ? `${message}\n${extra.detail}` : message);
    this.name = "OmpRpcError";
    this.kind = kind;
    this.command = extra.command;
    this.code = extra.code;
    this.detail = extra.detail;
  }
}

/**
 * The stderr line that explains a refusal to start, if there is one. omp writes
 * plain text here (it has no protocol left once it decides not to start).
 */
export function ompStartupHint(stderr: string): string | undefined {
  const lines = stderr.split("\n").filter((line) => line.trim().length > 0);
  return lines.find((line) => /no models? available|no default model|api key|did you mean|not logged in/i.test(line))?.trim();
}

interface PendingRequest {
  command: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | undefined;
}

export interface OmpTransportOptions {
  /** Working directory omp starts in; also what its session directory hash uses. */
  cwd: string;
  binary?: string;
  agentDir?: string;
  args?: string[];
  env?: OmpPathEnv;
  /** Set false to stay on protocol v1 (large frames then fail instead of chunking). */
  negotiateProtocol?: boolean;
  spawnImpl?: OmpSpawn;
  readyTimeoutMs?: number;
  stderrLimitBytes?: number;
}

export class OmpTransport extends EventEmitter {
  private readonly options: OmpTransportOptions;
  private readonly frames = new RpcFrameStream();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly promptWaiters = new Map<string, { resolve: (frame: PromptResultFrame) => void; reject: (error: Error) => void; timer: NodeJS.Timeout | undefined }>();
  private readonly stderrChunks: Buffer[] = [];
  private child: OmpChild | undefined;
  private nextId = 0;
  private readyFrame: ReadyFrame | undefined;
  private readyError: OmpRpcError | undefined;
  private exited = false;
  private closing = false;
  private protocolVersionValue = 1;
  private maxFrameBytesValue: number | undefined;
  private maxReassembledBytesValue: number | undefined;
  private stderrBytes = 0;
  private startPromise: Promise<ReadyFrame> | undefined;
  private resolveReady!: (frame: ReadyFrame) => void;
  private rejectReady!: (error: Error) => void;
  private readonly ready: Promise<ReadyFrame>;
  private exitPromise: Promise<void> | undefined;

  constructor(options: OmpTransportOptions) {
    super();
    this.options = options;
    this.ready = new Promise<ReadyFrame>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // An exit before start() is awaited must not surface as an unhandled rejection.
    void this.ready.catch(() => undefined);
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get protocolVersion(): number {
    return this.protocolVersionValue;
  }

  get maxFrameBytes(): number | undefined {
    return this.maxFrameBytesValue;
  }

  get maxReassembledFrameBytes(): number | undefined {
    return this.maxReassembledBytesValue;
  }

  get running(): boolean {
    return this.child !== undefined && !this.exited && !this.closing;
  }

  /** Everything the child wrote to stderr, trimmed to the configured tail. */
  stderrText(): string {
    return Buffer.concat(this.stderrChunks).toString("utf8");
  }

  /** Start the child and complete the handshake; resolves once the protocol is settled. */
  start(): Promise<ReadyFrame> {
    this.startPromise ??= this.launch();
    return this.startPromise;
  }

  private async launch(): Promise<ReadyFrame> {
    const options = this.options;
    const env = { ...process.env, ...options.env };
    const binary = options.binary && options.binary.length > 0 ? options.binary : resolveOmpBinary(env);
    const agentDir =
      options.agentDir && options.agentDir.length > 0
        ? options.agentDir
        : ompAgentDirOverride(env) ?? resolveOmpAgentDir(env);
    const args = ["--mode", "rpc", "--cwd", options.cwd, ...(options.args ?? [])];
    const spawnImpl = options.spawnImpl ?? defaultSpawn;

    let child: OmpChild;
    try {
      child = spawnImpl(binary, args, {
        cwd: options.cwd,
        env: { ...env, PI_CODING_AGENT_DIR: agentDir, PI_NO_TITLE: "1", PI_NOTIFICATIONS: "off" },
      });
    } catch (error) {
      throw new OmpRpcError("startup", ompMissingHint((error as Error).message, binary) ?? `could not start omp (${binary})`, { detail: (error as Error).message });
    }
    this.child = child;
    child.on("error", (error) => {
      if (!this.readyFrame) this.rejectReady(new OmpRpcError("startup", ompMissingHint(error.message, binary) ?? "omp could not be started", { detail: error.message }));
      this.emit("spawn_error", error);
    });
    child.on("exit", (code, signal) => this.handleExit(code, signal));
    if (!child.stdout || !child.stderr) {
      throw new OmpRpcError("startup", "omp started without pipes");
    }
    child.stdin?.on("error", (error) => {
      this.emit("stdin_error", error);
    });
    child.stdout.on("data", (chunk: Buffer) => this.handleStdout(chunk));
    child.stderr.on("data", (chunk: Buffer) => this.handleStderr(chunk));

    const timeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    const ready = await this.withTimeout(this.ready, timeoutMs, () =>
      new OmpRpcError("timeout", `omp sent no ready frame within ${timeoutMs} ms`, { detail: this.stderrText() }),
    );
    if ((ready.supportedProtocolVersions ?? []).includes(2) && options.negotiateProtocol !== false) {
      const negotiated = await this.send("negotiate_protocol", { protocolVersion: 2 }, { timeoutMs });
      this.protocolVersionValue = negotiated.protocolVersion ?? 2;
    }
    return ready;
  }

  /**
   * Send a command and resolve with its `response` payload. omp wraps most results in a
   * single-field envelope; by default the envelope is unwrapped exactly like omp's own
   * client does, so the value matches `RpcCommandResult<K>`. Pass `unwrap: false` (or use
   * `sendRaw`) to see the payload as it came off the wire.
   */
  send<K extends RpcCommandName>(
    command: K,
    params?: RpcCommandParams<K>,
    options: { timeoutMs?: number; id?: string; unwrap?: boolean } = {},
  ): Promise<RpcCommandResult<K>> {
    if (!this.child || this.exited || this.closing) {
      return Promise.reject(new OmpRpcError("exit", `omp is not running, ${command} was not sent`, { command }));
    }
    const id = options.id ?? `w${++this.nextId}`;
    const frame: OmpRpcFrame = { type: command, id };
    if (params && typeof params === "object") Object.assign(frame, params);
    const timeoutMs = options.timeoutMs ?? RPC_COMMAND_TIMEOUTS[command] ?? DEFAULT_COMMAND_TIMEOUT_MS;
    return new Promise<RpcCommandResult<K>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new OmpRpcError("timeout", `omp did not answer ${command} within ${timeoutMs} ms`, { command }));
      }, timeoutMs);
      const unwrap = options.unwrap !== false;
      this.pending.set(id, {
        command,
        resolve: (data) => {
          const value = unwrap ? unwrapCommandResult<unknown>(command, data) : data;
          resolve(value as RpcCommandResult<K>);
        },
        reject,
        timer,
      });
      this.writeFrame(frame);
    });
  }

  /** Send a command and resolve with the raw `response.data` payload, envelope intact. */
  sendRaw<K extends RpcCommandName>(
    command: K,
    params?: RpcCommandParams<K>,
    options: { timeoutMs?: number; id?: string } = {},
  ): Promise<unknown> {
    return this.send(command, params, { ...options, unwrap: false });
  }

  /**
   * Answer a control frame (extension UI or a host tool call). Control frames are
   * dispatched ahead of the command queue, so this never waits for a pending request.
   */
  writeControl(frame: RpcHostReply | ExtensionUiResponse): void {
    if (!this.child || this.exited || this.closing) {
      throw new OmpRpcError("exit", `omp is not running, ${String(frame.type)} was not sent`);
    }
    this.writeFrame({ ...frame });
  }

  /**
   * Resolve when the `prompt_result` for this request id arrives. Prompt completion
   * is not the same as its response, so callers that need the outcome await this.
   */
  awaitPromptResult(id: string, timeoutMs = 0): Promise<PromptResultFrame> {
    const settled = this.promptResults.get(id);
    if (settled) return Promise.resolve(settled);
    return new Promise<PromptResultFrame>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            this.promptWaiters.delete(id);
            reject(new OmpRpcError("timeout", `omp sent no prompt_result for ${id} within ${timeoutMs} ms`));
          }, timeoutMs)
        : undefined;
      this.promptWaiters.set(id, { resolve, reject, timer });
    });
  }

  private readonly promptResults = new Map<string, PromptResultFrame>();

  /** End the child: close stdin, wait, then escalate to SIGTERM and SIGKILL. */
  async close(graceMs = 3_000): Promise<void> {
    if (this.closing) {
      if (!this.exited) await this.exitPromise;
      return;
    }
    this.closing = true;
    this.failAll(new OmpRpcError("exit", "the omp process was closed"));
    const child = this.child;
    if (!child || this.exited) return;
    const exited = this.exitPromise ??= new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
    });
    child.stdin?.end();
    await waitOrTimeout(exited, graceMs, () => {
      if (!this.exited) child.kill("SIGTERM");
    });
    if (this.exited) return;
    await waitOrTimeout(exited, graceMs, () => {
      if (!this.exited) child.kill("SIGKILL");
    });
  }

  private writeFrame(frame: OmpRpcFrame): void {
    if (!this.child || this.exited || this.closing || !this.child.stdin || this.child.stdin.writableEnded || this.child.stdin.destroyed) {
      throw new OmpRpcError("exit", `omp is not running, ${String(frame.type)} was not sent`);
    }
    this.child.stdin.write(encodeCommandFrame(frame));
  }

  private handleStdout(chunk: Buffer): void {
    let frames: Record<string, unknown>[];
    try {
      frames = this.frames.push(chunk);
    } catch (error) {
      const protocolError = new OmpRpcError("protocol", (error as Error).message);
      if (!this.readyFrame) this.rejectReady(protocolError);
      this.failAll(protocolError);
      this.emit("protocol_error", protocolError);
      void this.close();
      return;
    }
    for (const frame of frames) this.handleFrame(frame);
  }

  private handleFrame(frame: Record<string, unknown>): void {
    const type = String(frame.type);
    if (type === "ready" && !this.readyFrame) {
      const ready = frame as ReadyFrame;
      this.readyFrame = ready;
      this.protocolVersionValue = ready.protocolVersion ?? 1;
      this.maxFrameBytesValue = ready.maxFrameBytes;
      this.maxReassembledBytesValue = ready.maxReassembledFrameBytes;
      this.resolveReady(ready);
      this.emit("ready", ready);
      return;
    }
    if (type === "response") {
      const id = typeof frame.id === "string" ? frame.id : undefined;
      const entry = id ? this.pending.get(id) : undefined;
      if (!entry || !id) {
        this.emit("unmatched_response", frame);
        return;
      }
      this.pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      if (frame.success === false) {
        entry.reject(new OmpRpcError("response", String(frame.error ?? "omp rejected the command"), {
          command: entry.command,
          code: typeof frame.code === "string" ? frame.code : undefined,
        }));
      } else {
        entry.resolve(frame.data);
      }
      this.emit("response", frame);
      return;
    }
    if (type === "prompt_result") {
      const id = typeof frame.id === "string" ? frame.id : undefined;
      if (id) {
        this.promptResults.set(id, frame as PromptResultFrame);
        const waiter = this.promptWaiters.get(id);
        if (waiter) {
          this.promptWaiters.delete(id);
          if (waiter.timer) clearTimeout(waiter.timer);
          waiter.resolve(frame as PromptResultFrame);
        }
      }
      this.emit("prompt_result", frame);
      return;
    }
    // The session layer reads frames nobody awaits by type; `frame` carries them all in one
    // place so it does not have to subscribe to omp's notification types one by one.
    this.emit("frame", frame);
    this.emit(type, frame);
  }

  private handleStderr(chunk: Buffer): void {
    this.stderrChunks.push(chunk);
    this.stderrBytes += chunk.byteLength;
    const limit = this.options.stderrLimitBytes ?? DEFAULT_STDERR_LIMIT_BYTES;
    while (this.stderrBytes > limit && this.stderrChunks.length > 1) {
      const dropped = this.stderrChunks.shift();
      this.stderrBytes -= dropped?.byteLength ?? 0;
    }
    this.emit("stderr", chunk.toString("utf8"));
  }

  private handleExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.exited = true;
    const detail = this.stderrText();
    const reason = `omp exited with code ${code ?? "null"}${signal ? ` (${signal})` : ""}`;
    const error = new OmpRpcError("exit", reason, { detail });
    if (!this.readyFrame) {
      this.readyError = new OmpRpcError("startup", reason, { detail });
      this.rejectReady(this.readyError);
    }
    this.failAll(error);
    this.emit("exit", { code, signal, stderr: detail });
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    for (const waiter of this.promptWaiters.values()) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.promptWaiters.clear();
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => Error): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(onTimeout()), timeoutMs);
      promise.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
      );
    });
  }
}

async function waitOrTimeout(exited: Promise<void>, ms: number, onTimeout: () => void): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          onTimeout();
          resolve();
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
