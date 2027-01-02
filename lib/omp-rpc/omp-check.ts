/**
 * Is `omp` installed and runnable? A first-time user without it otherwise meets a bare spawn
 * error; the page asks this once and says what to do next.
 */
import { execFile } from "node:child_process";
import { resolveOmpBinary } from "./paths";

export const OMP_INSTALL_URL = "https://omp.sh/docs/install";

export type OmpCheck =
  | { ok: true; binary: string; version: string }
  | { ok: false; binary: string; reason: "missing" | "failed"; detail: string };

export type OmpVersionRunner = (binary: string) => Promise<string>;

const defaultRunner: OmpVersionRunner = (binary) =>
  new Promise((resolve, reject) => {
    execFile(binary, ["--version"], { timeout: 8000, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });

export async function checkOmp(
  env: NodeJS.ProcessEnv = process.env,
  run: OmpVersionRunner = defaultRunner,
): Promise<OmpCheck> {
  const binary = resolveOmpBinary(env);
  try {
    const out = (await run(binary)).trim();
    return { ok: true, binary, version: out.split(/\r?\n/)[0] ?? out };
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    return {
      ok: false,
      binary,
      reason: e.code === "ENOENT" || e.code === "EACCES" ? "missing" : "failed",
      detail: e.message,
    };
  }
}

/** The sentence an omp spawn failure is shown as: what is wrong, then what to do. */
export function ompMissingHint(detail: string | undefined, binary: string): string | undefined {
  if (!detail || !/ENOENT|EACCES|not found/i.test(detail)) return undefined;
  return `omp was not found (${binary}). Install it from ${OMP_INSTALL_URL}, or set OMP_WEB_OMP_BINARY to its path, then restart Omp Web.`;
}
