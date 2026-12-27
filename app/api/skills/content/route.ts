import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// GET /api/skills/content?cwd=<path>&filePath=<loaded skill path>[&document=<path in the skill folder>]
// The resource loader is the allow-list: accepting any readable Markdown path
// here would turn the Skills panel into a general filesystem reader. `document`
// is another Markdown file under that skill's folder, where pi resolves the
// skill's relative links; its refusals name no filesystem path.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const cwd = searchParams.get("cwd");
  const filePath = searchParams.get("filePath");
  const document = searchParams.get("document");
  if (!cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });
  if (!filePath) return NextResponse.json({ error: "filePath required" }, { status: 400 });

  const settings = await getSettingsAdapter("skills");
  try {
    return NextResponse.json({
      ...(await settings.content({ cwd, filePath, document })),
      capabilities: settings.capabilities,
    });
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    // Node's errors name the path; a document's answer stays without one.
    if (document !== null) return NextResponse.json({ error: "Skill document could not be read" }, { status: 500 });
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
