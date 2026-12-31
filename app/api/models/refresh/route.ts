import { ompRuntimeRefusal } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function POST() {
  return ompRuntimeRefusal("Model catalogs are managed by omp itself; this endpoint refreshes pi's catalog only");
}
