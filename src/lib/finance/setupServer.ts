import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACCOUNT_ROLES } from "./roles";
import { templateFor } from "./templates/gcc";
import { DEFAULT_RULES } from "./post/defaultRules";
import { COUNTRIES, VAT_SCHEME_IDS, type FinanceCountry, type VatScheme } from "./vat/schemes";
import { readFinanceSettings } from "./settings";

const ERP_CONNECTORS = ["dynamics365", "sap_s4", "business_central"];

/** A finance ERP is connected (design section 13): then the ERP keeps the books by default. */
export async function erpConnected(admin: SupabaseClient, tenantId: string): Promise<string | null> {
  const { data } = await admin.from("tenant_connectors").select("connector_id, status").eq("tenant_id", tenantId).in("connector_id", ERP_CONNECTORS);
  const row = ((data ?? []) as { connector_id: string; status: string | null }[]).find((r) => r.status === "connected");
  return row ? row.connector_id : null;
}

export type SetupInput = { country: FinanceCountry; vat_scheme: VatScheme; go_live_date: string; fy_start_month: number; skip_codes: string[]; keep_books_here: boolean };

export function cleanSetup(body: Record<string, unknown>): { ok: true; value: SetupInput } | { ok: false; error: string } {
  const country = COUNTRIES.find((c) => c.id === body.country)?.id;
  if (!country) return { ok: false, error: "Choose the country" };
  const vat_scheme = VAT_SCHEME_IDS.find((v) => v === body.vat_scheme) ?? COUNTRIES.find((c) => c.id === country)!.scheme;
  const go = typeof body.go_live_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.go_live_date) ? body.go_live_date : null;
  if (!go) return { ok: false, error: "Choose the go-live date" };
  const m = Math.floor(Number(body.fy_start_month));
  if (!(m >= 1 && m <= 12)) return { ok: false, error: "Choose the first month of the year" };
  const skip = Array.isArray(body.skip_codes) ? body.skip_codes.filter((x): x is string => typeof x === "string").slice(0, 200) : [];
  return { ok: true, value: { country, vat_scheme, go_live_date: go, fy_start_month: m, skip_codes: skip, keep_books_here: body.keep_books_here === true } };
}

/** The four arguments of fin_setup. Rows carrying a role are always created; the admin may skip the others. */
export function setupPayload(input: SetupInput, currency: string, owner: "bpmsquare" | "erp") {
  const rows = templateFor(input.country, input.vat_scheme === "none").filter((r) => r.role || !input.skip_codes.includes(r.code));
  return {
    p_books: { base_currency: currency, fy_start_month: input.fy_start_month, go_live_date: input.go_live_date, country: input.country, vat_scheme: input.vat_scheme, owner, settings: readFinanceSettings({}) },
    p_accounts: rows.map((r) => ({ code: r.code, name: r.name, type: r.type, subtype: r.subtype, control: r.control ?? null, active: r.active })),
    p_roles: rows.filter((r) => r.role && (ACCOUNT_ROLES as readonly string[]).includes(r.role)).map((r) => ({ role: r.role, code: r.code })),
    p_rules: DEFAULT_RULES.map((r, i) => ({ ...r, match: r.match ?? {}, seq: i })),
  };
}
