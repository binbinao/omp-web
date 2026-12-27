import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { mcpRefusalResponse } from "@/lib/mcp-entry-request";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getSettingsAdapter } from "@/lib/settings";
import { settingsRefusalResponse } from "@/lib/settings/http";
import { SettingsRefusal } from "@/lib/settings/types";

export const dynamic = "force-dynamic";

// The only writer of the global `defaultTools` key: the built-in tool switches
// and the PowerShell switch (Windows) in Settings › General, and the Code mode choice (ADR 0006, chosen in Settings › MCP) both
// edit it, under the lock pi's SettingsManager takes on the same file. Settings
// › MCP saves the global `codemode.mode` and `codemode.inlineBudget` here too,
// under the same lock.
// Every refusal carries a `reason` code the panel translates, beside the
// English `error` it shows only as the diagnostic of an `internal` failure.

function errorResponse(error: unknown) {
  return mcpRefusalResponse(500, "internal", errorMessage(error));
}

export async function GET() {
  const settings = await getSettingsAdapter("toolSettings");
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
  const settings = await getSettingsAdapter("toolSettings");
  if (settings.unsupportedWrite) return settingsRefusalResponse(settings.unsupportedWrite);
  if (!isApiRequestAllowed(req)) {
    return mcpRefusalResponse(403, "request-denied", "Untrusted API request");
  }
  if (!hasJsonContentType(req)) {
    return mcpRefusalResponse(415, "content-type", "Content-Type must be application/json");
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return mcpRefusalResponse(400, "invalid-request", "Invalid JSON body");
  }
  try {
    return NextResponse.json(await settings.write(body));
  } catch (error) {
    if (error instanceof SettingsRefusal) return settingsRefusalResponse(error);
    return errorResponse(error);
  }
}
