import { NextResponse } from "next/server";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// GET /api/skills?cwd=<path>
// Uses DefaultResourceLoader (same logic as AgentSession startup) so settings.json
// skill paths, package skills, and .agents/skills directories are all included.
export async function GET(req: Request) {
  const settings = await getSettingsAdapter("skills");
  try {
    const { searchParams } = new URL(req.url);
    const cwd = searchParams.get("cwd") ?? "";
    return NextResponse.json({
      ...(await settings.list({ cwd })),
      capabilities: settings.capabilities,
    });
  } catch (e) {
    if (e instanceof SettingsRefusal) return settingsRefusalResponse(e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// PATCH /api/skills — toggle disable-model-invocation on SKILL.md files.
// Body: { cwd, filePath, disableModelInvocation } for one skill, or
// { cwd, filePaths, disableModelInvocation } for the panel's "Enable all" /
// "Disable all". `cwd` is the folder the panel lists skills for. A batch edits
// each file on its own and reports every one, so a skill the route refuses
// does not stop the rest.
export async function PATCH(req: Request) {
  const settings = await getSettingsAdapter("skills");
  try {
    const body = await req.json() as {
      cwd?: unknown;
      filePath?: unknown;
      filePaths?: unknown;
      disableModelInvocation?: unknown;
    };
    const { cwd, filePath, filePaths, disableModelInvocation } = body;
    if (cwd !== undefined && typeof cwd !== "string") {
      return NextResponse.json({ error: "cwd must be a path" }, { status: 400 });
    }
    if (typeof disableModelInvocation !== "boolean") {
      return NextResponse.json({ error: "disableModelInvocation must be a boolean" }, { status: 400 });
    }

    if (filePaths !== undefined) {
      if (!Array.isArray(filePaths) || !filePaths.every((item) => typeof item === "string" && item)) {
        return NextResponse.json({ error: "filePaths must be a list of paths" }, { status: 400 });
      }
      return NextResponse.json(await settings.setModelInvocation({
        cwd,
        filePaths: filePaths as string[],
        disableModelInvocation,
      }));
    }

    if (typeof filePath !== "string" || !filePath) return NextResponse.json({ error: "filePath required" }, { status: 400 });
    return NextResponse.json(await settings.setModelInvocation({
      cwd,
      filePath,
      disableModelInvocation,
    }));
  } catch (e) {
    if (e instanceof SettingsRefusal) return settingsRefusalResponse(e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
