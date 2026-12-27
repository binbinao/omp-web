import { getLiveRpcSession } from "./rpc-manager";
import { readSessionEntry, resolveSessionPath } from "./session-reader";
import type { SessionEntry } from "./types";

/**
 * One entry of a session by id, as the deferred thinking and tool-result image routes read it.
 * An open session answers from its wrapper's in-memory `SessionManager`, as the session and
 * context routes read it. An entry the wrapper does not hold (another pi process appended it)
 * falls back to the file. Null when there is no such session.
 */
export async function readSessionEntryById(
  sessionId: string,
  entryId: string,
): Promise<{ entry: SessionEntry | undefined } | null> {
  // The omp wrapper has no in-memory SessionManager; its child writes the
  // session file, so liveSessionManager() answers undefined and every entry
  // comes from the file.
  const live = getLiveRpcSession(sessionId);
  const manager = live?.liveSessionManager?.();
  const liveEntry = manager?.getEntry(entryId);
  if (liveEntry) return { entry: liveEntry };

  const filePath = (manager ? live?.sessionFile : undefined) || await resolveSessionPath(sessionId);
  if (!filePath) return manager ? { entry: undefined } : null;
  return { entry: await readSessionEntry(filePath, entryId) };
}
