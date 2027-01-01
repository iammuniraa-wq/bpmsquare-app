import type { SupabaseClient } from "@supabase/supabase-js";

// A ledger account as typed, checked before it is saved. The parent is verified to be a heading of this workspace.
const TYPES = ["asset", "liability", "equity", "income", "expense"];
const SUBTYPES: Record<string, string[]> = {
  asset: ["current_asset", "fixed_asset"], liability: ["current_liability", "long_term_liability"], equity: ["equity"],
  income: ["revenue", "other_income"], expense: ["cost_of_sales", "operating_expense", "other_expense"],
};
const CONTROLS = ["ar", "ap", "bank", "inventory", "vat"];

export type AccountValue = { code: string; name: string; name_ar: string | null; type: string; subtype: string; control: string | null; parent_id: string | null; is_heading: boolean; active: boolean; custom_data?: Record<string, unknown> | null };

export async function cleanAccount(db: SupabaseClient, tenantId: string, b: Record<string, unknown>, selfId: string | null): Promise<{ ok: true; value: AccountValue } | { ok: false; error: string }> {
  const code = String(b.code ?? "").trim().toUpperCase();
  if (!/^[0-9A-Z.\-]{1,12}$/.test(code)) return { ok: false, error: "Code is 1 to 12 digits, capitals, dots or dashes" };
  const name = String(b.name ?? "").trim();
  if (!name || name.length > 120) return { ok: false, error: "Name is 1 to 120 characters" };
  const type = String(b.type ?? "");
  if (!TYPES.includes(type)) return { ok: false, error: "Choose a type" };
  const subtype = String(b.subtype ?? "") || SUBTYPES[type][0];
  if (!SUBTYPES[type].includes(subtype)) return { ok: false, error: "The group does not fit the type" };
  const control = b.control ? String(b.control) : null;
  if (control && !CONTROLS.includes(control)) return { ok: false, error: "Unknown control" };
  let parent_id: string | null = null;
  if (b.parent_id) {
    const { data } = await db.from("fin_accounts").select("id, is_heading").eq("tenant_id", tenantId).eq("id", String(b.parent_id)).maybeSingle();
    if (!data || !(data as { is_heading: boolean }).is_heading || (data as { id: string }).id === selfId) return { ok: false, error: "The parent must be a heading account" };
    parent_id = (data as { id: string }).id;
  }
  const custom = b.custom_data && typeof b.custom_data === "object" ? Object.fromEntries(Object.entries(b.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_"))) : undefined;
  return {
    ok: true,
    value: {
      code, name, name_ar: b.name_ar ? String(b.name_ar).slice(0, 120) : null, type, subtype, control, parent_id,
      is_heading: b.is_heading === true, active: b.active !== false, ...(custom ? { custom_data: custom } : {}),
    },
  };
}
