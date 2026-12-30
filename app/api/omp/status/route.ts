import { NextResponse } from "next/server";
import { checkOmp } from "@/lib/omp-rpc/omp-check";
import { ompRuntimeEnabled } from "@/lib/omp-rpc/omp-runtime";

export const dynamic = "force-dynamic";

/** Whether the omp runtime is in use and its binary runs: the first-run page's check. */
export async function GET() {
  if (!ompRuntimeEnabled()) return NextResponse.json({ runtime: "pi" });
  const check = await checkOmp();
  return NextResponse.json({ runtime: "omp", ...check });
}
