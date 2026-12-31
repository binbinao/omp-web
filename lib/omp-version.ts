/** Pure helpers for normalizing and formatting the `omp` version returned by `/api/omp/status`. */

export interface OmpStatusPayload {
  runtime?: string;
  ok?: boolean;
  version?: unknown;
}

/**
 * Strips extra lines, surrounding whitespace, a leading `omp` prefix (e.g. `"omp 19.2.0"` or
 * `"omp/19.2.0"`), and any leading `v` characters before a digit (avoiding `"vv1.2.3"`).
 */
export function normalizeOmpVersion(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return undefined;
  const normalized = firstLine
    .replace(/^omp(?:\s+|\/|$)/i, "")
    .trim()
    .replace(/^v+(?=\d)/i, "");
  return normalized || undefined;
}

/** Extracts a normalized version from an `/api/omp/status` response when `ok` is strictly `true`. */
export function extractOmpVersion(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const status = payload as OmpStatusPayload;
  if (status.ok !== true) return undefined;
  return normalizeOmpVersion(status.version);
}

/** Formats the hero metadata label (`"omp v19.2.0"` for numeric versions, `"omp nightly"` otherwise). */
export function formatOmpVersionLabel(version: string | undefined): string | undefined {
  const normalized = normalizeOmpVersion(version);
  if (!normalized) return undefined;
  return /^\d/.test(normalized) ? `omp v${normalized}` : `omp ${normalized}`;
}
