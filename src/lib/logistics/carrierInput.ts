import "server-only";
import { assertSafeHttpsUrl } from "@/lib/net/safeHost";

/** The tracking address is only ever a link a person opens; it is still checked like any tenant-typed URL. */
export async function cleanCarrier(body: unknown, create: boolean): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (create || "name" in b) {
    const name = String(b.name ?? "").trim().slice(0, 120);
    if (!name) return { ok: false, error: "Name is required" };
    out.name = name;
  }
  for (const f of ["code", "phone"] as const) if (f in b) out[f] = String(b[f] ?? "").trim().slice(0, 40) || null;
  if ("tracking_url" in b) {
    const url = String(b.tracking_url ?? "").trim().slice(0, 500);
    if (url) {
      try { await assertSafeHttpsUrl(url.replaceAll("{tracking}", "1")); }
      catch (e) { return { ok: false, error: (e as Error).message }; }
    }
    out.tracking_url = url || null;
  }
  if (b.status === "active" || b.status === "inactive") out.status = b.status;
  return { ok: true, value: out };
}
