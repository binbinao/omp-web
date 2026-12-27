import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  const message = error instanceof SyntaxError ? "Invalid JSON in global settings.json"
    : error instanceof Error ? error.message : String(error);
  return NextResponse.json({ error: message }, { status: 500 });
}

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET() {
  const settings = await getSettingsAdapter("httpProxy");
  try {
    return NextResponse.json({
      ...(await settings.read()),
      capabilities: settings.capabilities,
    }, NO_STORE);
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  const settings = await getSettingsAdapter("httpProxy");
  if (settings.unsupportedWrite) return settingsRefusalResponse(settings.unsupportedWrite);
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    return NextResponse.json(await settings.write(body), NO_STORE);
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}
