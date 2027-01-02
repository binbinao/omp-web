/**
 * Where omp keeps its binary, its agent directory and its session files.
 *
 * Port of `@oh-my-pi/pi-utils/src/dirs.ts` and
 * `@oh-my-pi/pi-coding-agent/src/session/session-paths.ts` at 19.8.14, covering only
 * the parts this app needs. The rules are env-var driven and differ per platform:
 * `PI_CODING_AGENT_DIR` overrides the agent directory outright, a named profile
 * (`OMP_PROFILE`/`PI_PROFILE`) replaces it with `<config>/profiles/<name>/agent`, and
 * on Linux an existing `$XDG_DATA_HOME/omp` (or `~/.local/share/omp`) flattens the
 * `agent/` level away. Never hardcode `~/.omp/agent`: resolve it here.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Config directory relative to the home directory when `PI_CONFIG_DIR` is unset. */
export const OMP_CONFIG_DIR_NAME = ".omp";

export interface OmpPathEnv {
  [key: string]: string | undefined;
}

function trimmedEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

/** Expand a leading `~`, `~/`, or `~\` against `home`. */
export function expandTilde(value: string, home = os.homedir()): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    const rest = value.slice(2).replace(/\\/g, "/");
    return rest.length > 0 ? path.join(home, rest) : home;
  }
  return value;
}

function activeProfile(env: OmpPathEnv): string | undefined {
  const raw = env.OMP_PROFILE !== undefined ? env.OMP_PROFILE : env.PI_PROFILE;
  return trimmedEnv(raw);
}

/** Canonical path where the filesystem allows it, otherwise the lexical absolute path. */
function canonical(candidate: string): string {
  try {
    return fs.realpathSync(candidate);
  } catch {
    return path.resolve(candidate);
  }
}

/** Whether `relative` (from `path.relative(root, target)`) stays at or inside `root`. */
function isWithin(relative: string): boolean {
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Config root (`~/.omp`, or `$PI_CONFIG_DIR` when set); shared by every profile. */
export function resolveOmpConfigRoot(env: OmpPathEnv = process.env, home = os.homedir()): string {
  const configured = trimmedEnv(env.PI_CONFIG_DIR);
  if (!configured) return path.join(home, OMP_CONFIG_DIR_NAME);
  const expanded = expandTilde(configured, home);
  return path.isAbsolute(expanded) ? expanded : path.join(home, expanded);
}

/**
 * The agent directory omp would use for this environment (`~/.omp/agent` by default).
 *
 * A named profile derives its own directory and ignores `PI_CODING_AGENT_DIR`, which is
 * omp's own rule: the override is captured before a profile is activated and restored
 * when the profile is cleared.
 */
export function resolveOmpAgentDir(env: OmpPathEnv = process.env, home = os.homedir()): string {
  const profile = activeProfile(env);
  if (profile) return path.join(resolveOmpConfigRoot(env, home), "profiles", profile, "agent");
  const override = trimmedEnv(env.PI_CODING_AGENT_DIR);
  if (override) return path.resolve(expandTilde(override, home));
  return path.join(resolveOmpConfigRoot(env, home), "agent");
}

/**
 * On Linux, an existing `$XDG_DATA_HOME/omp` (defaulting to `~/.local/share/omp`)
 * redirects session storage there and drops the `agent/` level; without that directory
 * storage stays under the agent directory. Other platforms never redirect.
 */
function xdgDataRoot(env: OmpPathEnv, home: string, platform: string): string | undefined {
  if (platform !== "linux") return undefined;
  const raw = trimmedEnv(env.XDG_DATA_HOME);
  const configured = raw ? expandTilde(raw, home) : path.join(home, ".local", "share");
  const appRoot = path.join(configured, "omp");
  return fs.existsSync(appRoot) ? appRoot : undefined;
}

/** Session root (`<agentDir>/sessions`, or `<xdg>/omp/sessions` on Linux with XDG data). */
export function resolveOmpSessionsDir(
  agentDir = resolveOmpAgentDir(),
  env: OmpPathEnv = process.env,
  home = os.homedir(),
  platform = process.platform,
): string {
  const xdg = xdgDataRoot(env, home, platform);
  return xdg ? path.join(xdg, "sessions") : path.join(agentDir, "sessions");
}

/** Agent directory this app pins on the child through `OMP_WEB_OMP_AGENT_DIR`. */
export function ompAgentDirOverride(env: OmpPathEnv = process.env, home = os.homedir()): string | undefined {
  const override = trimmedEnv(env.OMP_WEB_OMP_AGENT_DIR);
  return override ? path.resolve(expandTilde(override, home)) : undefined;
}

/**
 * Project directory omp derives from a working directory: `-Documents-web` for a
 * home-relative path, `-tmp-x` under the temp root, and `--Users-name-web--` outside
 * both. The temp root is checked first because on Windows it nests inside home.
 */
export function encodeOmpProjectDirName(cwd: string, home = os.homedir(), tempRoot = os.tmpdir()): string {
  const resolved = canonical(path.resolve(cwd));
  const relativeToHome = path.relative(canonical(home), resolved);
  const relativeToTemp = path.relative(canonical(tempRoot), resolved);
  if (isWithin(relativeToTemp)) return encodeRelative("-tmp", relativeToTemp);
  if (isWithin(relativeToHome)) return encodeRelative("-", relativeToHome);
  return `--${resolved.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

function encodeRelative(prefix: string, relative: string): string {
  const encoded = relative.replace(/[/\\:]/g, "-");
  if (!encoded) return prefix;
  return prefix.endsWith("-") ? `${prefix}${encoded}` : `${prefix}-${encoded}`;
}

/** The session directory omp would use for one working directory. */
export function sessionsDirForCwd(
  cwd: string,
  sessionsDir = resolveOmpSessionsDir(),
  home = os.homedir(),
  tempRoot = os.tmpdir(),
): string {
  return path.join(sessionsDir, encodeOmpProjectDirName(cwd, home, tempRoot));
}

/** `2026-10-26T18-29-27-740Z_<uuidv7>.jsonl`, the only shape omp writes. */
export const OMP_SESSION_FILE = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z_([A-Za-z0-9-]+)\.jsonl$/;

/** Timestamp and session id parsed out of an omp session file name. */
export function parseOmpSessionFileName(name: string): { timestamp: Date; sessionId: string } | undefined {
  const match = OMP_SESSION_FILE.exec(name);
  if (!match) return undefined;
  const [, head, minutes, seconds, millis, sessionId] = match;
  const timestamp = new Date(`${head}:${minutes}:${seconds}.${millis}Z`);
  return Number.isNaN(timestamp.getTime()) ? undefined : { timestamp, sessionId };
}

/** Sibling directory omp keeps session artifacts in: the file name without `.jsonl`. */
export function ompSessionArtifactsDir(sessionFile: string): string {
  return sessionFile.endsWith(".jsonl") ? sessionFile.slice(0, -"jsonl".length - 1) : sessionFile;
}

/**
 * Path to the omp executable: `OMP_WEB_OMP_BINARY` when set, then the usual install
 * locations, then the bare name so the child process searches `PATH` at spawn time.
 */
export function resolveOmpBinary(env: OmpPathEnv = process.env, home = os.homedir()): string {
  const configured = trimmedEnv(env.OMP_WEB_OMP_BINARY);
  if (configured) return expandTilde(configured, home);
  const candidates = [
    path.join(home, ".bun", "bin", "omp"),
    path.join(home, ".local", "bin", "omp"),
    "/opt/homebrew/bin/omp",
    "/usr/local/bin/omp",
  ];
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return "omp";
}
