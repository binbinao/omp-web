const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Whether the browser is visiting a non-loopback address (LAN / public host). */
export function isNonLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return false;
  return !LOOPBACK_HOSTS.has(normalized);
}
