import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { mcpRefusalResponse } from "@/lib/mcp-entry-request";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// GET /api/project-trust?cwd=<folder>: the trust status, and the servers the
// project's `.pi/mcp.json` declares, so the trust dialog lists what trusting
// would connect before anyone trusts the folder (ADR 0006). The listing reads
// the files only, like GET /api/mcp: no server is spawned, no value resolved,
// no `!command` run, and env and header values never leave the server.
export async function GET(req: Request) {
  const settings = await getSettingsAdapter("trust");
  try {
    const cwd = new URL(req.url).searchParams.get("cwd");
    return NextResponse.json({
      ...(await settings.read({ cwd })),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return mcpRefusalResponse(403, "request-denied", "Untrusted API request");
  if (!hasJsonContentType(req)) return mcpRefusalResponse(415, "content-type", "Content-Type must be application/json");
  const settings = await getSettingsAdapter("trust");
  try {
    // A body that is not JSON names no cwd.
    const body = await req.json().catch(() => null) as { cwd?: unknown } | null;
    return NextResponse.json(await settings.write({ cwd: body?.cwd }));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return mcpRefusalResponse(500, "internal", errorMessage(error));
  }
}
