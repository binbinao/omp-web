import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { invalidateModelRuntimeWithExtensions } from "@/lib/model-runtime";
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
  } finally {
    // The provider lists share one extension-loaded runtime, and a package can
    // add or drop a provider; an update that failed halfway may have, too. An
    // in-place update keeps the package's path, so its new code shows after
    // /reload, or once a session start in a project has moved the SDK's
    // extension factory cache, when the runtime is next built (at the latest
    // when it expires).
    invalidateModelRuntimeWithExtensions();
  }
}
