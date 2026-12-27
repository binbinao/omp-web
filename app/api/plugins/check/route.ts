import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const settings = await getSettingsAdapter("plugins");
  try {
    const body = await req.json() as {
      cwd?: unknown;
      source?: unknown;
      scope?: unknown;
    };
    return NextResponse.json(await settings.checkUpdates(body));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
