/**
 * Deletes one family member (side chat or settled subagent) through the session route.
 * Answers the error message to show, or null on success.
 */
export async function deleteFamilyMember(
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error || `HTTP ${res.status}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
