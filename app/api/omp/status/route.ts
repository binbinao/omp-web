import { NextResponse } from "next/server";
import { checkOmp } from "@/lib/omp-rpc/omp-check";

export const dynamic = "force-dynamic";

/** Reports whether the omp binary runs: the first-run page's check. */
export async function GET() {
  const check = await checkOmp();
  return NextResponse.json({ runtime: "omp", ...check });
}
