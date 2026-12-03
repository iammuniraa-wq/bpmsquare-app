// Every call of the technical-bid screens (the contract is the list in lib/tender/technical/types.ts). The server's own words are shown.

export type BidResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export const bidUrl = (opportunityId: string, path = "") => `/api/opportunities/${opportunityId}/technical${path}`;

export async function bidFetch<T = unknown>(opportunityId: string, path: string, method = "GET", body?: unknown): Promise<BidResult<T>> {
  try {
    const res = await fetch(bidUrl(opportunityId, path), {
      method,
      cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: (json as { error?: string }).error ?? "Could not save" };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, status: 0, error: "Could not reach the server" };
  }
}
