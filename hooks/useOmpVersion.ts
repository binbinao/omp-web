"use client";

import { useEffect, useState } from "react";
import { extractOmpVersion } from "@/lib/omp-version";

let cachedVersion: string | undefined;
let resolved = false;
let pending: Promise<string | undefined> | null = null;

/**
 * Fetches `/api/omp/status` once and caches the normalized `omp` version across callers.
 * A resolved response (including `ok: false`) is cached; transport errors clear the in-flight
 * promise so a later mount can retry.
 */
export function loadOmpVersion(fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  if (resolved) return Promise.resolve(cachedVersion);
  if (pending) return pending;
  pending = fetchImpl("/api/omp/status", { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) {
        pending = null;
        return undefined;
      }
      const version = extractOmpVersion(await res.json());
      cachedVersion = version;
      resolved = true;
      return version;
    })
    .catch(() => {
      pending = null;
      return undefined;
    });
  return pending;
}

/** Clears the cached `omp` version state (used by unit tests). */
export function resetOmpVersionCache(): void {
  cachedVersion = undefined;
  resolved = false;
  pending = null;
}

/** Returns the normalized installed `omp` version, or `undefined` while loading or unavailable. */
export function useOmpVersion(): string | undefined {
  const [version, setVersion] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (resolved) {
      setVersion(cachedVersion);
      return;
    }
    let cancelled = false;
    void loadOmpVersion().then((next) => {
      if (!cancelled) setVersion(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return version;
}
