export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** One call to the production plan API. A refusal comes back as the server's own words. */
export async function api<T = unknown>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const r = await fetch(`/api/production-plan${path}`, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    if (r.status === 204) return { ok: true, data: null as T };
    const j = (await r.json().catch(() => null)) as (T & { error?: unknown }) | null;
    if (!r.ok) return { ok: false, error: typeof j?.error === "string" ? j.error : "That did not work. Try again." };
    return { ok: true, data: j as T };
  } catch {
    return { ok: false, error: "The connection failed. Try again." };
  }
}

export const chunks = <T,>(list: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
