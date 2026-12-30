import { NextResponse } from "next/server";
import type { SkillInstallScope } from "@/lib/api-types";
import { errorMessage } from "@/lib/errors";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const settings = await getSettingsAdapter("skills");
  try {
    const body = await req.json() as {
      cwd?: unknown;
      package?: unknown;
      scope?: unknown;
    };
    const cwd = typeof body.cwd === "string" ? body.cwd : "";
    const pkg = typeof body.package === "string" ? body.package : undefined;
    const scope = body.scope === "global" || body.scope === "project"
      ? body.scope as SkillInstallScope
      : undefined;
    if ((pkg && !scope) || (!pkg && scope)) {
      return NextResponse.json({ error: "package and scope must be provided together" }, { status: 400 });
    }

    return NextResponse.json(await settings.checkUpdates({ cwd, package: pkg, scope }));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: 500 },
    );
  }
}
