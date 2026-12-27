import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// Settings › General's choices for pi's own `steeringMode` (#1771) and
// `followUpMode`, the TUI's /settings "Steering mode" and "Follow-up mode":
// how many queued steers or follow-ups a turn takes. Written to the global
// settings.json under the lock pi's SettingsManager takes; "one-at-a-time" is
// pi's default, so choosing it removes the key. A project's .pi/settings.json
// still overrides them, as in pi. pi reads an older file's `queueMode` as
// `steeringMode` (SettingsManager.migrateSettings) and drops it.

function errorResponse(error: unknown) {
  return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
}

export async function GET() {
  const settings = await getSettingsAdapter("queueModes");
  try {
    return NextResponse.json({
      ...(await settings.read()),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  const settings = await getSettingsAdapter("queueModes");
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
    return NextResponse.json(await settings.write(body));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}
