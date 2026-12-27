import { NextResponse } from "next/server";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { generateSessionTitle } from "@/lib/session-title";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import { invalidateSessionListCache, resolveSessionPath } from "@/lib/session-reader";
import { errorMessage, httpErrorStatus } from "@/lib/errors";
import { ompRuntimeEnabled } from "@/lib/omp-rpc/omp-runtime";
import { piSession } from "@/lib/session-wrapper";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Naming a session runs a pi model call against the wrapper's `inner`
    // AgentSession; the omp wrapper has none.
    if (ompRuntimeEnabled()) {
      return NextResponse.json(
        { error: "Session auto-naming is not available with the omp runtime" },
        { status: 400 },
      );
    }

    const existing = getRpcSession(id);
    const { session } = existing?.isAlive()
      ? { session: existing }
      : await startRpcSession(id, filePath, undefined);

    // globalThis keeps wrappers alive across dev hot reloads; older instances
    // may predate waitUntilReady(), but those have already completed startup.
    await session.waitUntilReady?.();
    const pi = piSession(session);
    if (!pi) {
      return NextResponse.json(
        { error: "Session auto-naming is not available with the omp runtime" },
        { status: 400 },
      );
    }
    const result = await generateSessionTitle(pi.agentSession as unknown as AgentSession);

    if (!session.isAlive()) {
      return NextResponse.json(
        { error: "The session was closed while its title was being generated. Please try again." },
        { status: 409 },
      );
    }

    pi.agentSession.setSessionName(result.title);
    invalidateSessionListCache();
    return NextResponse.json({ title: result.title, usage: result.usage ?? null });
  } catch (error) {
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: httpErrorStatus(error) },
    );
  }
}
