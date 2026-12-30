import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { encodeCommandFrame, JsonLineFramer, RpcFrameDecoder, RpcFrameError, RpcFrameStream } = await jiti.import("./frame-codec.ts");
const { MAX_RPC_FRAME_BYTES, RPC_CHUNK_PAYLOAD_BYTES } = await jiti.import("./wire.ts");

test("splits lines across chunk boundaries without decoding a half character", () => {
  const framer = new JsonLineFramer();
  const text = JSON.stringify({ type: "notice", text: "中文" });
  const bytes = Buffer.from(`${text}\n${text}\n`, "utf8");
  const cut = bytes.indexOf(Buffer.from("中", "utf8")) + 1;
  const first = framer.push(bytes.subarray(0, cut));
  assert.deepEqual(first, []);
  assert.ok(framer.pendingBytes > 0);
  const rest = framer.push(bytes.subarray(cut));
  assert.deepEqual(rest, [text, text]);
  assert.equal(framer.pendingBytes, 0);
});

test("keeps a trailing line for the next chunk and flushes it at the end", () => {
  const framer = new JsonLineFramer();
  assert.deepEqual(framer.push("{\"type\":\"ready\"}\n{\"type\":"), ["{\"type\":\"ready\"}"]);
  assert.equal(framer.pendingBytes, 8);
  assert.equal(framer.takePending().toString("utf8"), "{\"type\":");
  assert.equal(framer.pendingBytes, 0);
});

test("rejects a line over the 1 MiB transport ceiling", () => {
  const framer = new JsonLineFramer();
  assert.throws(() => framer.push(`${"x".repeat(MAX_RPC_FRAME_BYTES)}\n`), RpcFrameError);
  const spread = new JsonLineFramer();
  assert.throws(() => spread.push("y".repeat(MAX_RPC_FRAME_BYTES)), RpcFrameError);
  const growing = new JsonLineFramer();
  growing.push("z".repeat(MAX_RPC_FRAME_BYTES - 1));
  assert.throws(() => growing.push("z"), RpcFrameError);
});

function chunkFrames(payload, chunkId = "rpc-1") {
  const bytes = Buffer.from(payload, "utf8");
  const count = Math.ceil(bytes.length / RPC_CHUNK_PAYLOAD_BYTES);
  return Array.from({ length: count }, (_, index) => ({
    type: "rpc_chunk",
    chunkId,
    index,
    count,
    byteLength: bytes.length,
    data: bytes.subarray(index * RPC_CHUNK_PAYLOAD_BYTES, (index + 1) * RPC_CHUNK_PAYLOAD_BYTES).toString("base64"),
  }));
}

test("passes ordinary frames through and reassembles chunked ones", () => {
  const stream = new RpcFrameStream();
  assert.deepEqual(stream.push('{"type":"ready","protocolVersion":1}\n'), [{ type: "ready", protocolVersion: 1 }]);
  const payload = JSON.stringify({ type: "response", id: "1", command: "get_messages", success: true, data: { text: "z".repeat(1_200_000) } });
  const chunks = chunkFrames(payload);
  assert.deepEqual(stream.push(`${JSON.stringify(chunks[0])}\n`), []);
  const frames = [];
  for (const chunk of chunks.slice(1)) frames.push(...stream.push(`${JSON.stringify(chunk)}\n`));
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0], JSON.parse(payload));
  assert.deepEqual(stream.end(), []);
});

test("skips empty lines and fails the stream on a partial last line", () => {
  const stream = new RpcFrameStream();
  assert.deepEqual(stream.push('\n\n{"type":"notice"}\n'), [{ type: "notice" }]);
  stream.push('{"type":"not');
  assert.throws(() => stream.end(), RpcFrameError);
});

test("fails a stream that is not JSON", () => {
  const stream = new RpcFrameStream();
  assert.throws(() => stream.push("not json\n"), RpcFrameError);
});

test("rejects malformed chunk sequences", () => {
  const payload = JSON.stringify({ type: "response", data: "q".repeat(1_100_000) });
  const big = chunkFrames(payload);
  const decoder = new RpcFrameDecoder();

  assert.throws(() => decoder.push(big[1]), /must start at index 0/);
  const short = new RpcFrameDecoder();
  assert.throws(() => short.push({ ...big[0], byteLength: 10 }), /metadata/);
  const bad = new RpcFrameDecoder();
  assert.throws(() => bad.push({ ...big[0], data: "!!!!" }), /chunk data/);
  const interrupted = new RpcFrameDecoder();
  interrupted.push(big[0]);
  assert.equal(interrupted.assembling, true);
  assert.throws(() => interrupted.push({ type: "response" }), /interrupted/);
  assert.equal(interrupted.assembling, false);
  const mismatch = new RpcFrameDecoder();
  mismatch.push(big[0]);
  assert.throws(() => mismatch.push({ ...big[1], chunkId: "rpc-2" }), /mismatch/);
  assert.equal(mismatch.assembling, false);
  const wrongLength = new RpcFrameDecoder();
  wrongLength.push(big[0]);
  assert.throws(() => wrongLength.push({ ...big[1], byteLength: big[1].byteLength + RPC_CHUNK_PAYLOAD_BYTES }), /mismatch/);
  assert.equal(wrongLength.assembling, false);
  const recovered = chunkFrames(payload, "rpc-ok");
  let decoded;
  for (const chunk of recovered) decoded = mismatch.push(chunk);
  assert.deepEqual(decoded, JSON.parse(payload));
  assert.ok(big.length >= 2);
});

test("encodes a command frame as one newline-delimited line", () => {
  assert.equal(encodeCommandFrame({ type: "get_state", id: "7" }), '{"type":"get_state","id":"7"}\n');
});