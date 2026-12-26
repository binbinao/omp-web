import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createJiti } from 'jiti';

const REPO = "/Users/jiduobin/Documents/deepseek-harness/default-workspace/omp-web";
const NL = String.fromCharCode(10);
const jiti = createJiti(import.meta.url);
const { OmpTransport } = await jiti.import(REPO + '/lib/omp-rpc/transport.ts');
const paths = await jiti.import(REPO + '/lib/omp-rpc/paths.ts');
const wire = await jiti.import(REPO + '/lib/omp-rpc/wire.ts');

const outDir = process.argv[2] || '/tmp/omp-probe-out';
fs.mkdirSync(outDir, { recursive: true });
const dumpPath = outDir + '/frames.jsonl';
fs.writeFileSync(dumpPath, '');
const counts = new Map();
const KEEP_PER_TYPE = 2;
const SAMPLE_CHARS = 1500;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-probe-'));
const agentDir = path.join(root, 'agent');
fs.mkdirSync(agentDir, { recursive: true });
fs.writeFileSync(path.join(root, 'hello.txt'), 'hello from probe' + NL);

let requestCount = 0;
let chatCount = 0;
let realTurn = 0;
function sseChunk(res, delta, finish) {
  const chunk = { id: 'chatcmpl-probe', object: 'chat.completion.chunk', created: 1, model: 'mock-1', choices: [{ index: 0, delta, finish_reason: finish ?? null }] };
  res.write('data: ' + JSON.stringify(chunk) + NL + NL);
}
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = String(req.url || '');
    if (url.indexOf('/models') >= 0) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-1', object: 'model' }] }));
      return;
    }
    requestCount += 1;
    const isChat = body.length > 0 && body.indexOf('"messages"') >= 0;
    if (isChat) chatCount += 1;
    const isRealTurn = body.length > 5000 && body.indexOf('"tools"') >= 0;
    if (isRealTurn) realTurn += 1;
    fs.appendFileSync(outDir + '/requests.log', [req.method, url, String(body.length), isChat ? 'chat' : 'other'].join(' ') + NL);
    if (isRealTurn && realTurn <= 2) {
      try { fs.writeFileSync(outDir + '/request-' + requestCount + '.json', JSON.stringify(JSON.parse(body), null, 2)); } catch (e) { fs.writeFileSync(outDir + '/request-' + requestCount + '.json', body); }
    }
    const withToolResult = body.indexOf('toolResult') >= 0 || body.indexOf('"role":"tool"') >= 0;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    sseChunk(res, { role: 'assistant', content: '' });
    if (!isRealTurn || realTurn > 1 || withToolResult) {
      sseChunk(res, { content: 'done' }, 'stop');
    } else {
      sseChunk(res, { tool_calls: [{ index: 0, id: 'call_probe_1', type: 'function', function: { name: 'read', arguments: '{"path":"hello.txt"}' } }] }, 'tool_calls');
    }
    res.write('data: [DONE]' + NL + NL);
    res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

fs.writeFileSync(agentDir + '/models.yml', [
  'providers:',
  '  mock:',
  '    baseUrl: http://127.0.0.1:' + port + '/v1',
  '    api: openai-completions',
  '    apiKey: mock-key',
  '    authHeader: true',
  '    models:',
  '      - id: mock-1',
  '        name: Mock One',
  '        contextWindow: 128000',
  '        maxTokens: 4096',
  '        cost:',
  '          input: 0',
  '          output: 0',
  '          cacheRead: 0',
  '          cacheWrite: 0',
  '',
].join(NL));

const transport = new OmpTransport({
  cwd: root,
  binary: paths.resolveOmpBinary({}, os.homedir()),
  agentDir,
  args: ['--provider', 'mock', '--model', 'mock-1'],
  env: { HOME: root },
  readyTimeoutMs: 60000,
});
const record = (kind) => (frame) => {
  const seen = (counts.get(kind) ?? 0) + 1;
  counts.set(kind, seen);
  let text = '';
  try { text = JSON.stringify(frame); } catch (e) { text = 'unserializable'; }
  if (seen <= KEEP_PER_TYPE) {
    fs.appendFileSync(dumpPath, JSON.stringify({ kind, at: Date.now(), sample: text.slice(0, SAMPLE_CHARS) }) + NL);
  }
};
transport.on('ready', record('ready'));
for (const t of wire.RPC_AGENT_EVENT_TYPES) transport.on(t, record(t));
for (const t of ['prompt_result', 'session_settled', 'available_commands_update', 'command_output', 'session_info_update', 'config_update', 'extension_ui_request', 'extension_error', 'notice', 'queue_update', 'rpc_frame_error', 'response']) transport.on(t, record(t));
transport.on('protocol_error', (e) => { counts.set('protocol_error', (counts.get('protocol_error') ?? 0) + 1); fs.appendFileSync(dumpPath, JSON.stringify({ kind: 'protocol_error', message: String(e && e.message ? e.message : e) }) + NL); });
transport.on('exit', (info) => { counts.set('exit', (counts.get('exit') ?? 0) + 1); fs.appendFileSync(dumpPath, JSON.stringify({ kind: 'exit', info }) + NL); });

await transport.start();
const state = await transport.send('get_state');
await transport.send('prompt', { message: 'Read the file hello.txt with the read tool, then reply with the single word done.' }, { id: 'probe-1' });
const promptResult = await transport.awaitPromptResult('probe-1', 120000);
await new Promise((r) => setTimeout(r, 1500));
const messages = await transport.send('get_messages');
const stats = await transport.send('get_session_stats');
const commands = await transport.send('get_available_commands');
const tools = state && state.dumpTools ? state.dumpTools : [];
fs.writeFileSync(outDir + '/state.json', JSON.stringify({ ...state, dumpTools: tools.slice(0, 3), dumpToolCount: tools.length, systemPrompt: String(state && state.systemPrompt ? state.systemPrompt : '').slice(0, 400) }, null, 2));
fs.writeFileSync(outDir + '/messages.json', JSON.stringify(messages, null, 2));
fs.writeFileSync(outDir + '/stats.json', JSON.stringify(stats, null, 2));
fs.writeFileSync(outDir + '/prompt-result.json', JSON.stringify(promptResult, null, 2));
fs.writeFileSync(outDir + '/commands.json', JSON.stringify(commands, null, 2));
transport.close();
server.close();
await new Promise((r) => setTimeout(r, 300));

const lines = [];
for (const [key, n] of counts) {
  const first = fs.readFileSync(dumpPath, 'utf8').split(NL).filter((l) => l.indexOf('"kind":"' + key + '"') >= 0)[0] ?? '';
  lines.push(key + ' x' + n + (first ? '  ' + first.slice(0, 1100) : ''));
}
fs.writeFileSync(outDir + '/summary.txt', lines.join(NL + NL));
process.stdout.write('outDir=' + outDir + NL + lines.join(NL + NL) + NL);