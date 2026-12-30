/**
 * Client-side half of omp's RPC transport codec (`omp --mode rpc`).
 *
 * omp writes newline-delimited JSON: one object per line, no framing around the line
 * itself. Protocol v2 additionally splits a logical frame that is larger than the
 * 1 MiB line ceiling into `rpc_chunk` lines, so the reader has to split bytes on `\n`,
 * parse each line, and reassemble chunked frames before handing them on.
 *
 * This is a port of the reader side of `src/modes/rpc/rpc-frame.ts` at
 * `@oh-my-pi/pi-coding-agent` 19.8.14: the byte ceiling, the chunk metadata rules,
 * the base64 round-trip check and the "sequence must start at index 0 and be
 * contiguous" rule are all omp's, so a malformed stream fails the same way it would
 * there instead of being silently tolerated.
 */

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
  RPC_CHUNK_PAYLOAD_BYTES,
  type RpcChunkFrame,
} from "./wire";

/** A `\n`-delimited frame or chunk line longer than this is not a frame at all. */
const MAX_LINE_BYTES = MAX_RPC_FRAME_BYTES;
/** Ceiling on how many chunks one logical frame may be split into. */
const MAX_CHUNK_COUNT = Math.ceil(MAX_RPC_REASSEMBLED_BYTES / RPC_CHUNK_PAYLOAD_BYTES);

/** A stream that cannot be a valid omp RPC session: bad chunk sequence, bad JSON, truncated frame. */
export class RpcFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RpcFrameError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRpcChunkFrame(value: Record<string, unknown>): value is RpcChunkFrame {
  return value.type === "rpc_chunk";
}

/**
 * Split a byte stream into JSONL lines.
 *
 * The whole line is decoded once, after it is complete, so a multi-byte character split
 * across two chunks is never decoded into U+FFFD. A line over [#maxLineBytes] fails the
 * stream rather than being buffered without bound.
 */
export class JsonLineFramer {
  readonly maxLineBytes: number;
  #pending: Buffer[] = [];
  #pendingBytes = 0;

  constructor(maxLineBytes = MAX_LINE_BYTES) {
    this.maxLineBytes = maxLineBytes;
  }

  /** Bytes held for a line that has not ended yet. */
  get pendingBytes(): number {
    return this.#pendingBytes;
  }

  /** Complete lines (without the terminator) found in `chunk`. */
  push(chunk: Buffer | string): string[] {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    if (bytes.length === 0) return [];
    const buffer = this.#pendingBytes > 0
      ? Buffer.concat([...this.#pending, bytes], this.#pendingBytes + bytes.length)
      : bytes;
    this.#pending = [];
    this.#pendingBytes = 0;
    const complete: string[] = [];
    let start = 0;
    for (;;) {
      const terminator = buffer.indexOf(0x0a, start);
      if (terminator === -1) {
        const tail = buffer.subarray(start);
        if (tail.length >= this.maxLineBytes) throw this.#tooLong(tail.length);
        if (tail.length > 0) {
          this.#pending = [tail];
          this.#pendingBytes = tail.length;
        }
        return complete;
      }
      const length = terminator - start;
      if (length >= this.maxLineBytes) throw this.#tooLong(length);
      complete.push(buffer.toString("utf8", start, terminator));
      start = terminator + 1;
    }
  }

  /** Bytes left after the last terminator. Non-empty at EOF means the stream was truncated. */
  takePending(): Buffer {
    if (this.#pendingBytes === 0) return Buffer.alloc(0);
    const joined = Buffer.concat(this.#pending, this.#pendingBytes);
    this.#pending = [];
    this.#pendingBytes = 0;
    return joined;
  }

  #tooLong(length: number): RpcFrameError {
    return new RpcFrameError(`RPC frame exceeded the transport limit (${length} bytes)`);
  }
}

/**
 * Reassemble protocol v2 `rpc_chunk` lines into logical frames.
 *
 * Feed it every parsed line in arrival order; it returns `undefined` while a chunked frame
 * is still incomplete and the frame object otherwise. A chunk line arriving in the middle
 * of another sequence, or a frame with a different chunk id, count or byte length,
 * fails the stream: the decoder never guesses which sequence a stray chunk belongs to.
 */
export class RpcFrameDecoder {
  #pending?: {
    chunkId: string;
    count: number;
    byteLength: number;
    nextIndex: number;
    chunks: Buffer[];
    receivedBytes: number;
  };

  /** True while a logical frame is waiting for its next chunk. */
  get assembling(): boolean {
    return this.#pending !== undefined;
  }

  push(value: unknown): Record<string, unknown> | undefined {
    try {
      if (!isRecord(value)) throw new RpcFrameError("RPC frame must be an object");
      if (!isRpcChunkFrame(value)) {
        if (this.#pending) throw new RpcFrameError("RPC chunk sequence interrupted");
        return value;
      }
      return this.#pushChunk(value);
    } catch (error) {
      this.#pending = undefined;
      throw error;
    }
  }

  #pushChunk(value: RpcChunkFrame): Record<string, unknown> | undefined {
    const { chunkId, index, count, byteLength, data } = value;
    if (
      typeof chunkId !== "string"
      || chunkId.length === 0
      || chunkId.length > 128
      || !Number.isSafeInteger(index)
      || !Number.isSafeInteger(count)
      || !Number.isSafeInteger(byteLength)
      || index < 0
      || count < 2
      || count > MAX_CHUNK_COUNT
      || index >= count
      || byteLength < MAX_RPC_FRAME_BYTES
      || byteLength > MAX_RPC_REASSEMBLED_BYTES
    )
      throw new RpcFrameError("Invalid RPC chunk metadata");
    const bytes = decodeBase64Chunk(data);
    if (bytes.byteLength > RPC_CHUNK_PAYLOAD_BYTES) throw new RpcFrameError("RPC chunk payload exceeds the transport limit");

    if (!this.#pending) {
      if (index !== 0) throw new RpcFrameError("RPC chunk sequence must start at index 0");
      this.#pending = { chunkId, count, byteLength, nextIndex: 0, chunks: [], receivedBytes: 0 };
    }
    const pending = this.#pending;
    if (
      pending.chunkId !== chunkId
      || pending.count !== count
      || pending.byteLength !== byteLength
      || pending.nextIndex !== index
    )
      throw new RpcFrameError("RPC chunk sequence mismatch");
    pending.chunks.push(bytes);
    pending.receivedBytes += bytes.byteLength;
    pending.nextIndex++;
    if (pending.receivedBytes > pending.byteLength) throw new RpcFrameError("RPC chunk sequence exceeds declared length");
    if (pending.nextIndex < pending.count) return undefined;
    if (pending.receivedBytes !== pending.byteLength) throw new RpcFrameError("RPC chunk sequence length mismatch");

    this.#pending = undefined;
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(pending.chunks));
    const frame: unknown = JSON.parse(decoded);
    if (!isRecord(frame)) throw new RpcFrameError("RPC frame must be an object");
    return frame;
  }
}

function decodeBase64Chunk(data: unknown): Buffer {
  if (
    typeof data !== "string"
    || data.length === 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)
  )
    throw new RpcFrameError("Invalid RPC chunk data");
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64") !== data) throw new RpcFrameError("Invalid RPC chunk data");
  return bytes;
}

/**
 * Bytes to lines to logical frames: the reader the transport feeds from stdout.
 *
 * Empty lines are skipped (omp ignores them too). A line that is not JSON fails the whole
 * stream: a partial or interleaved frame cannot be recovered from, and continuing would
 * pair a response with the wrong request.
 */
export class RpcFrameStream {
  readonly #framer: JsonLineFramer;
  #decoder = new RpcFrameDecoder();

  constructor(maxLineBytes?: number) {
    this.#framer = new JsonLineFramer(maxLineBytes);
  }

  /** Logical frames completed by `chunk`, in order. */
  push(chunk: Buffer | string): Record<string, unknown>[] {
    const frames: Record<string, unknown>[] = [];
    for (const line of this.#framer.push(chunk)) {
      const frame = this.#decodeLine(line);
      if (frame) frames.push(frame);
    }
    return frames;
  }

  /** Frames still pending after the stream ends; a partial line fails the stream. */
  end(): Record<string, unknown>[] {
    const trailing = this.#framer.takePending();
    if (trailing.length > 0)
      throw new RpcFrameError(`RPC stream ended with an incomplete frame (${trailing.length} bytes)`);
    if (this.#decoder.assembling) throw new RpcFrameError("RPC stream ended with an incomplete chunk sequence");
    return [];
  }

  #decodeLine(line: string): Record<string, unknown> | undefined {
    const text = line.trim();
    if (text.length === 0) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new RpcFrameError("Failed to parse an RPC frame as JSON");
    }
    return this.#decoder.push(parsed);
  }
}

/** One command frame as the physical line omp reads from stdin. */
export function encodeCommandFrame(frame: Record<string, unknown>): string {
  return `${JSON.stringify(frame)}\n`;
}