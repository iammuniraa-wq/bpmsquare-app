import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid, ownsRow } from "./server";

export const STOCK_FIELDS = ["stock_managed", "barcode", "track_batch", "track_serial", "track_expiry", "shelf_life_days", "inspect_on_receipt", "weight_kg", "volume_m3", "reorder_level", "default_warehouse_id"] as const;

const FLAGS = ["stock_managed", "track_batch", "track_serial", "track_expiry", "inspect_on_receipt"] as const;

/** The stock part of a product save: only listed fields, numbers non-negative, the warehouse one of this tenant's. */
export async function cleanStockFields(
  db: SupabaseClient, tenantId: string, body: Record<string, unknown>,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string; status: number }> {
  const out: Record<string, unknown> = {};
  const fail = (error: string, status = 400) => ({ ok: false as const, error, status });
  for (const f of FLAGS) if (typeof body[f] === "boolean") out[f] = body[f];
  if ("barcode" in body) out.barcode = String(body.barcode ?? "").trim().slice(0, 60) || null;
  for (const f of ["shelf_life_days", "weight_kg", "volume_m3", "reorder_level"] as const) {
    if (!(f in body)) continue;
    if (body[f] === null || body[f] === "") { out[f] = null; continue; }
    const n = Number(body[f]);
    if (!Number.isFinite(n) || n < 0 || n > 1e9 || (f === "shelf_life_days" && !Number.isInteger(n))) return fail(`${f.replaceAll("_", " ")} is not valid`);
    out[f] = n;
  }
  if ("default_warehouse_id" in body) {
    const id = body.default_warehouse_id;
    if (id && !(isUuid(id) && await ownsRow(db, tenantId, "warehouses", id))) return fail("Warehouse not found", 422);
    out.default_warehouse_id = id || null;
  }
  return { ok: true, value: out };
}
