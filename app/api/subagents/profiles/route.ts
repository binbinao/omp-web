import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal, type SubagentProfileInput } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  const message = errorMessage(error);
  return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
}

export async function GET(req: Request) {
  const settings = await getSettingsAdapter("subagents");
  try {
    const cwd = new URL(req.url).searchParams.get("cwd");
    return NextResponse.json({
      ...(await settings.listProfiles({ cwd })),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  const settings = await getSettingsAdapter("subagents");
  try {
    const body = await req.json() as {
      cwd?: unknown;
      scope?: unknown;
      profile?: Omit<SubagentProfileInput, "name"> & { name?: unknown };
    };
    if (!body.profile || typeof body.profile.name !== "string") {
      return NextResponse.json({ error: "profile required" }, { status: 400 });
    }
    return NextResponse.json(await settings.saveProfile({
      cwd: body.cwd,
      scope: body.scope,
      profile: body.profile as SubagentProfileInput,
    }));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}

export async function PATCH(req: Request) {
  const settings = await getSettingsAdapter("subagents");
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown; enabled?: unknown };
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled required" }, { status: 400 });
    return NextResponse.json(await settings.setProfileDisabled({
      cwd: body.cwd,
      scope: body.scope,
      name: body.name,
      enabled: body.enabled,
    }));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  const settings = await getSettingsAdapter("subagents");
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown };
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    return NextResponse.json(await settings.deleteProfile({
      cwd: body.cwd,
      scope: body.scope,
      name: body.name,
    }));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}
