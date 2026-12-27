import { NextResponse } from "next/server";
import { stripAnsi } from "@/lib/ansi";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// POST /api/skills/install  body: { package: string; scope: "global" | "project"; cwd?: string }
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  const settings = await getSettingsAdapter("skills");
  try {
    const { package: pkg, scope, cwd } = await req.json() as { package?: string; scope?: string; cwd?: string };
    if (!pkg?.trim()) return NextResponse.json({ error: "package required" }, { status: 400 });
    return NextResponse.json(await settings.install({ package: pkg, scope, cwd }));
  } catch (e: unknown) {
    if (e instanceof SettingsRefusal) return settingsRefusalResponse(e);
    const err = e as { stdout?: string; stderr?: string; message?: string };
    const output = stripAnsi((err.stdout ?? "") + (err.stderr ?? ""));
    return NextResponse.json({ error: output || (err.message ?? String(e)) }, { status: 500 });
  }
}
