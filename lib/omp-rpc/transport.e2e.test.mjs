import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OmpTransport } = await jiti.import("./transport.ts");
const { resolveOmpBinary, resolveOmpSessionsDir, sessionsDirForCwd, parseOmpSessionFileName } = await jiti.import("./paths.ts");

function startMockModel() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const payload = body ? JSON.parse(body) : {};
      requests.push({ url: req.url, payload });
      if (req.url && req.url.includes("models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "mock-1", object: "model" }] }));
        return;
      }
      const id = "chatcmpl-mock";
      if (payload.stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const chunk = (delta, finish) =>
          `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 1, model: payload.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`;
        res.write(chunk({ role: "assistant", content: "" }));
        res.write(chunk({ content: "ok" }));
        res.write(chunk({}, "stop"));
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id,
          object: "chat.completion",
          created: 1,
          model: payload.model,
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        }),
      );
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function writeMockModels(agentDir, baseUrl) {
  fs.mkdirSync(agentDir, { recursive: true });
  const yamlLines = [
    "providers:",
    "  mock:",
    `    baseUrl: ${baseUrl}/v1` ,
    "    api: openai-completions",
    "    apiKey: mock-key",
    "    authHeader: true",
    "    models:",
    "      - id: mock-1",
    "        name: Mock One",
    "        contextWindow: 128000",
    "        maxTokens: 4096",
    "        cost:",
    "          input: 0",
    "          output: 0",
    "          cacheRead: 0",
    "          cacheWrite: 0",
  ];
  fs.writeFileSync(path.join(agentDir, "models.yml"), yamlLines.join("\n") + "\n");
}

const AGENT_EVENT_TYPES = [
  "agent_start",
  "turn_start",
  "message_start",
  "message_update",
  "message_end",
  "turn_end",
  "agent_end",
];

const hasOmp = fs.existsSync(resolveOmpBinary({}, os.homedir()));

for (const name of ["handshake and state", "prompt run"]) {
  test(`the real omp binary: ${name}`, { timeout: 180000, skip: hasOmp ? false : "omp is not installed" }, async () => {
    const mock = await startMockModel();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-web-e2e-"));
    const agentDir = path.join(root, "agent");
    writeMockModels(agentDir, mock.url);
    const transport = new OmpTransport({
      cwd: root,
      binary: resolveOmpBinary({}, os.homedir()),
      agentDir,
      args: ["--provider", "mock", "--model", "mock-1"],
      env: { HOME: root },
      readyTimeoutMs: 60000,
    });
    const events = [];
    for (const type of AGENT_EVENT_TYPES) transport.on(type, (frame) => events.push({ type, frame }));
    try {
      const ready = await transport.start();
      assert.equal(ready.type, "ready");
      assert.equal(transport.protocolVersion, 2);
      const state = await transport.send("get_state");
      assert.ok(state.sessionId, "get_state should report a session id");
      const expectedDir = sessionsDirForCwd(root, resolveOmpSessionsDir(agentDir));
      assert.ok(
        String(state.sessionFile).startsWith(expectedDir + path.sep),
        `the session file ${state.sessionFile} should live in ${expectedDir}`,
      );
      const parsed = parseOmpSessionFileName(path.basename(String(state.sessionFile)));
      assert.equal(parsed?.sessionId, state.sessionId, "the file name should carry the session id");
      if (name === "handshake and state") {
        const models = await transport.send("get_available_models");
        const listed = models.filter((model) => model.provider === "mock");
        assert.equal(listed.length, 1);
        assert.equal(listed[0].id, "mock-1");
        return;
      }
      const ack = await transport.send("prompt", { message: "reply with the single word ok" }, { id: "e2e-prompt-1" });
      assert.notEqual(ack?.agentInvoked, false, "the prompt should be handed to the agent");
      const result = await transport.awaitPromptResult("e2e-prompt-1", 60000);
      assert.equal(result.status, "completed");
      assert.equal(result.agentInvoked, true);
      for (const type of ["message_start", "message_update", "turn_end", "agent_end"]) {
        assert.ok(events.some((entry) => entry.type === type), `${type} should fire`);
      }
      const messages = await transport.send("get_messages");
      const assistant = messages.filter((message) => message.role === "assistant").at(-1);
      const text = (assistant?.content ?? [])
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("");
      assert.match(text, /ok/i, "the assistant text should reach the transcript");
      assert.ok(fs.existsSync(String(state.sessionFile)), "the session file should exist after a run");
      const raw = fs.readFileSync(String(state.sessionFile), "utf8").trimEnd().split("\n");
      const titleSlot = JSON.parse(raw[0]);
      const header = JSON.parse(raw[1]);
      assert.equal(titleSlot.type, "title", "line 1 is the fixed-width title slot");
      assert.equal(titleSlot.v, 1);
      assert.equal(header.type, "session", "line 2 is the session header");
      assert.equal(header.id, state.sessionId);
      assert.equal(header.cwd, root);
      assert.ok(mock.requests.some((request) => request.url.endsWith("/chat/completions")), "the model should be called");
    } catch (error) {
      const stderr = transport.stderrText();
      if (stderr) error.message += `\n--- omp stderr ---\n${stderr}`;
      throw error;
    } finally {
      await transport.close(300);
      await mock.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

}
