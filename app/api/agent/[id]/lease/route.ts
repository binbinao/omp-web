import { NextResponse } from "next/server";
import { getRpcSession } from "@/lib/rpc-manager";

// POST /api/agent/[id]/lease - Reports the live session's current activity.
// Never starts a wrapper.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = getRpcSession(id);
  const alive = Boolean(session?.isAlive());
  return NextResponse.json({
    success: true,
    running: alive && session!.isRunning(),
    awaitingInput: alive && session!.isAwaitingInput(),
    subagentsActive: false,
  }, { headers: { "Cache-Control": "no-store" } });
}
