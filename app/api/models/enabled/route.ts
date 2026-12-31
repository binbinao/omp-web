import { ompRuntimeRefusal } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    allEnabled: true,
    patterns: null,
    stalePatterns: [],
    enabledTotal: 0,
    availableTotal: 0,
    providers: [],
    scope: "global",
    settingsPath: "",
    editable: false,
    runtime: "omp",
  });
}

export async function PUT() {
  return ompRuntimeRefusal("Enabled models are managed by omp itself; this endpoint writes pi's settings.json only");
}
