import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal, type PluginsActionInput } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const settings = await getSettingsAdapter("plugins");
  try {
    const cwd = new URL(req.url).searchParams.get("cwd") ?? "";
    return NextResponse.json({
      ...(await settings.list({ cwd })),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  const settings = await getSettingsAdapter("plugins");
  try {
    const body = await req.json() as PluginsActionInput;
    return NextResponse.json({
      ...(await settings.act(body)),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
