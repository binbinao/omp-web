import { NextResponse } from "next/server";
import { SettingsRefusal } from "./types";

/** The one HTTP mapping for a settings adapter refusal; keeps each route's existing JSON shape. */
export function settingsRefusalResponse(error: SettingsRefusal): NextResponse {
  return NextResponse.json(
    { error: error.message, ...(error.reason ? { reason: error.reason } : {}), ...error.extra },
    { status: error.status },
  );
}

/** Shared 409 refusal for pi-only routes when the omp runtime is active. */
export function ompRuntimeRefusal(message: string): NextResponse {
  return NextResponse.json({ error: message, reason: "omp-runtime" }, { status: 409 });
}
