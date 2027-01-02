import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { OmpTransport } = await jiti.import("../lib/omp-rpc/transport.ts");

const transport = new OmpTransport({
  cwd: process.env.PROBE_CWD ?? "/tmp/omp-web-e2e",
  agentDir: process.env.OMP_WEB_OMP_AGENT_DIR ?? "/tmp/omp-real-agent",
  binary: process.env.OMP_WEB_OMP_BINARY ?? "/Users/jiduobin/.bun/bin/omp",
  args: ["--no-session"],
});
await transport.start();
try {
  const models = await transport.send("get_available_models");
  const state = await transport.send("get_state");
  const levels = await transport.send("get_available_thinking_levels");
  console.log(JSON.stringify({
    modelCount: Array.isArray(models) ? models.length : models,
    modelSample: (Array.isArray(models) ? models.slice(0, 4) : []).map((m) => ({
      provider: m.provider, id: m.id, name: m.name, input: m.input,
      thinking: m.thinking ? { mode: m.thinking.mode, efforts: m.thinking.efforts, defaultLevel: m.thinking.defaultLevel } : null,
    })),
    providers: Array.isArray(models) ? [...new Set(models.map((m) => m.provider))] : null,
    state: { model: state?.model ? { provider: state.model.provider, id: state.model.id } : null, thinkingLevel: state?.thinkingLevel, sessionFile: state?.sessionFile ?? null, sessionId: state?.sessionId },
    levels,
  }, null, 1));
} finally {
  await transport.close();
}