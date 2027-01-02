import { NextResponse } from "next/server";
import type { AppUpdateResponse } from "@/lib/api-types";
import { fetchLatestAppUpdate } from "@/lib/app-update";
import { createRefreshingCache } from "@/lib/refreshing-cache";
import { errorMessage } from "@/lib/errors";
import { isPiOffline } from "@/lib/pi-offline";

export const dynamic = "force-dynamic";

const CURRENT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const SKIP_VERSION_CHECK = process.env.OMP_WEB_SKIP_VERSION_CHECK === "1" || isPiOffline();

const loadUpdateStatus = createRefreshingCache(
  "omp-web:app-update",
  CACHE_TTL_MS,
  () => fetchLatestAppUpdate(CURRENT_VERSION),
);

export async function GET() {
  if (SKIP_VERSION_CHECK) {
    return NextResponse.json({
      currentVersion: CURRENT_VERSION,
      latestVersion: CURRENT_VERSION,
      updateAvailable: false,
      releaseUrl: "",
    } satisfies AppUpdateResponse);
  }
  try {
    return NextResponse.json(await loadUpdateStatus());
  } catch (error) {
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: 502 },
    );
  }
}
