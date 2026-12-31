import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Web cards are pi's extension UI (ADR 0008); the omp runtime has no ui host,
// so no session holds cards.
export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("request") !== null) {
    return NextResponse.json({ error: "No card for this request" }, { status: 404 });
  }
  if (url.searchParams.get("tool") === null) {
    return NextResponse.json(
      { cards: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json({ error: "No card for this tool" }, { status: 404 });
}
