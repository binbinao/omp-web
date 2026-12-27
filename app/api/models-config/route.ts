import { NextResponse } from "next/server";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getSettingsAdapter("models");
  try {
    return NextResponse.json({
      ...(await settings.readConfig()),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  const settings = await getSettingsAdapter("models");
  if (settings.configWriteRefusal) return settingsRefusalResponse(settings.configWriteRefusal);
  try {
    const body = await req.json() as Record<string, unknown>;
    return NextResponse.json(await settings.writeConfig(body));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
