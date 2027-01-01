import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FinBooks } from "../types";
import { linesFor, type Amount } from "../post/engine";
import { loadRuleset } from "../post/load/ruleset";
import { decimalsOf } from "../money";
import { LAYOUTS, LAYOUT_NOTE, computeReturn, type ReturnFigures, type TaxLine } from "./layouts";

// VAT return for a period (design 11): boxes from the posted tax lines, then filing stores the figures and posts the
// settlement (output and input VAT cleared to VAT payable). Box layouts: to check against current ZATCA/FTA forms before release.

export type VatReturnView = { from: string; to: string; scheme: string; note: string; figures: ReturnFigures; filed: FiledReturn[] };
export type FiledReturn = { id: string; from_date: string; to_date: string; filed_at: string; figures: ReturnFigures; entry_id: string | null };

export async function loadTaxLines(admin: SupabaseClient, tenantId: string, from: string, to: string): Promise<TaxLine[]> {
  const out: TaxLine[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await admin.from("fin_tax_lines").select("direction, category, treatment, taxable_base, vat_base")
      .eq("tenant_id", tenantId).gte("entry_date", from).lte("entry_date", to).order("id").range(page * 1000, page * 1000 + 999);
    if (error || !data?.length) break;
    out.push(...(data as TaxLine[]).map((t) => ({ ...t, taxable_base: Number(t.taxable_base), vat_base: Number(t.vat_base) })));
    if (data.length < 1000) break;
  }
  return out;
}

export async function vatReturnView(admin: SupabaseClient, tenantId: string, books: FinBooks, from: string, to: string): Promise<VatReturnView | null> {
  if (books.vat_scheme === "none") return null;
  const layout = LAYOUTS[books.vat_scheme];
  const [lines, { data: filed }] = await Promise.all([
    loadTaxLines(admin, tenantId, from, to),
    admin.from("fin_vat_returns").select("id, from_date, to_date, filed_at, figures, entry_id").eq("tenant_id", tenantId).order("to_date", { ascending: false }).limit(24),
  ]);
  return { from, to, scheme: books.vat_scheme, note: LAYOUT_NOTE, figures: computeReturn(layout, lines), filed: (filed ?? []) as FiledReturn[] };
}

/** The settlement lines: output VAT (with the self-assessed reverse charge) and input VAT cleared, the net to VAT payable. */
export async function settlementLines(admin: SupabaseClient, tenantId: string, books: FinBooks, f: ReturnFigures) {
  const output = f.outputVat + f.reverseChargeVat;
  if (output === 0 && f.inputVat === 0) return { lines: [] };
  const amounts: Amount[] = [
    { key: "output", value: output },
    { key: "input", value: f.inputVat },
    { key: "net", value: f.net },
  ].filter((a) => a.value !== 0);
  return linesFor("vat.settlement", amounts, await loadRuleset(admin, tenantId), decimalsOf(books.base_currency));
}
