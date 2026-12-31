import { ompRuntimeRefusal } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function POST() {
  return ompRuntimeRefusal("Provider credentials are managed by omp itself; this endpoint writes pi's auth.json only");
}
