import { NextResponse } from "next/server";
import {
  getSessionListVersion,
  listAllSessions,
  listSessionSummaries,
} from "@/lib/session-reader";
import {
  getAwaitingInputRpcSessionIds,
  getRunningRpcSessionIds,
  withSubagentDisplayStatus,
} from "@/lib/rpc-manager";
import { startServerPerf } from "@/lib/perf";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const perf = startServerPerf("GET /api/sessions");
  try {
    const searchParams = new URL(req.url).searchParams;
    const force = searchParams.get("force") === "1";
    // `summary=1` serves header/stat metadata so the sidebar can paint without
    // waiting for every session transcript to be parsed.
    const summary = searchParams.get("summary") === "1";
    perf?.span("start");
    // Capture before awaiting: mutations during the scan still require a later refresh.
    const sessionListVersion = getSessionListVersion();
    const persistedSessions = summary
      ? await listSessionSummaries()
      : await listAllSessions({ force });
    perf?.span("scan+projects");
    const sessions = withSubagentDisplayStatus(persistedSessions);
    const body = {
      sessions,
      sessionListVersion,
      runningSessionIds: getRunningRpcSessionIds(),
      awaitingInputSessionIds: getAwaitingInputRpcSessionIds(),
      completionNotificationSuppressedSessionIds: [],
    };
    return perf?.attach(NextResponse.json(body, { headers: { "Cache-Control": "no-store" } }))
      ?? NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
