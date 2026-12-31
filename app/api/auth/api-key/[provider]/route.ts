import { ompRuntimeRefusal } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

function ompAuthRefusal() {
  return ompRuntimeRefusal("Provider credentials are managed by omp itself; this endpoint writes pi's auth.json only");
}

export async function POST() {
  return ompAuthRefusal();
}

export async function DELETE() {
  return ompAuthRefusal();
}
