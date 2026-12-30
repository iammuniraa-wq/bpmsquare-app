export type WarehouseInput = {
  code?: string; name?: string; address?: string | null; city?: string | null; country?: string | null;
  bins_enabled?: boolean; allow_negative?: boolean; is_default?: boolean; status?: "active" | "inactive";
  custom_data?: Record<string, unknown>;
};

/** Explicit field allowlist; `create` also demands code and name. */
export function cleanWarehouse(body: unknown, create: boolean): { ok: true; value: WarehouseInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: WarehouseInput = {};
  if (create || "code" in b) {
    const code = String(b.code ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return { ok: false, error: "Code: up to 20 letters, digits, - or _" };
    out.code = code;
  }
  if (create || "name" in b) {
    const name = String(b.name ?? "").trim().slice(0, 120);
    if (!name) return { ok: false, error: "Name is required" };
    out.name = name;
  }
  for (const f of ["address", "city", "country"] as const) if (f in b) out[f] = String(b[f] ?? "").trim().slice(0, 300) || null;
  for (const f of ["bins_enabled", "allow_negative", "is_default"] as const) if (typeof b[f] === "boolean") out[f] = b[f] as boolean;
  if (b.status === "active" || b.status === "inactive") out.status = b.status;
  if (b.custom_data && typeof b.custom_data === "object") {
    out.custom_data = Object.fromEntries(Object.entries(b.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_")));
  }
  return { ok: true, value: out };
}
