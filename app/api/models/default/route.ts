import { ompRuntimeRefusal } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function PUT() {
  return ompRuntimeRefusal("Default model and thinking level are managed by omp itself; this endpoint writes pi's settings.json only");
}
