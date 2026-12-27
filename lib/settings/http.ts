import { NextResponse } from "next/server";
import { SettingsRefusal } from "./types";

/** The one HTTP mapping for a settings adapter refusal; keeps each route's existing JSON shape. */
export function settingsRefusalResponse(error: SettingsRefusal): NextResponse {
  return NextResponse.json(
    { error: error.message, ...(error.reason ? { reason: error.reason } : {}), ...error.extra },
    { status: error.status },
  );
}
