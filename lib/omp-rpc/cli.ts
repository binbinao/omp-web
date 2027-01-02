import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ompAgentDirOverride, resolveOmpAgentDir, resolveOmpBinary } from "./paths";

const execFileAsync = promisify(execFile);

export interface OmpCliResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the omp CLI once and returns its output. The child is pointed at the
 * agent directory the omp runtime sessions use (an explicit
 * `OMP_WEB_OMP_AGENT_DIR` wins over the derived one), so the settings routes
 * and the runtime agree on where plugins, agents and config live. A non-zero
 * exit is a normal result; callers turn it into their own response.
 */
export async function runOmpCli(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 120_000,
  cwd?: string,
): Promise<OmpCliResult> {
  const pinnedEnv = {
    ...env,
    PI_CODING_AGENT_DIR: ompAgentDirOverride(env) ?? resolveOmpAgentDir(env),
  };
  try {
    const { stdout, stderr } = await execFileAsync(resolveOmpBinary(env), args as string[], {
      env: pinnedEnv,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      ...(cwd ? { cwd } : {}),
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof failed.code === "number" ? failed.code : 1,
      stdout: typeof failed.stdout === "string" ? failed.stdout : "",
      stderr: typeof failed.stderr === "string" ? failed.stderr : String(error),
    };
  }
}

/** The first non-empty line, the part of an omp error worth showing. */
export function firstOmpError(result: Pick<OmpCliResult, "stderr" | "stdout">): string {
  const text = (result.stderr || result.stdout).trim();
  const line = text.split("\n").map((part) => part.trim()).find((part) => part.length > 0);
  return line || "omp command failed";
}
