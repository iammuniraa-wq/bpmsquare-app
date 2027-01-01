import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invoiceFinance } from "./invoiceLink";
import { roundTo } from "./money";

// Contract billing (design F5): what the project's Invoicing tab shows and what "Create invoice" may ask when the books are kept
// here. Null in every other workspace, so the tab stays exactly as it was.

export type ProjectBilling = { einvoicing: boolean; retentionHeld: number; retentionReleased: number };
export type BillingChoice = { billing_kind: "standard" | "advance" | "progress" | "retention_release"; retention_pct: number; advance_recovered: number };

export async function projectBilling(admin: SupabaseClient, tenantId: string, projectId: string): Promise<ProjectBilling | null> {
  try {
    const fin = await invoiceFinance(admin, tenantId);
    if (!fin.on) return null;
    const { data, error } = await admin.from("invoices").select("billing_kind, retention_held, total, status")
      .eq("tenant_id", tenantId).eq("contract_project_id", projectId).not("status", "in", "(draft,cancelled)").limit(2000);
    if (error) return { einvoicing: fin.einvoicing, retentionHeld: 0, retentionReleased: 0 };
    const rows = (data ?? []) as { billing_kind: string | null; retention_held: number | null; total: number | null }[];
    return {
      einvoicing: fin.einvoicing,
      retentionHeld: roundTo(rows.reduce((s, r) => s + Number(r.retention_held ?? 0), 0), 2),
      retentionReleased: roundTo(rows.filter((r) => r.billing_kind === "retention_release").reduce((s, r) => s + Number(r.total ?? 0), 0), 2),
    };
  } catch {
    return null;
  }
}

/** Reads the billing choice of "Create invoice"; an error names what is wrong. Advance recovery and retention release need the
 *  e-invoice prepayment treatment and are not offered while e-invoicing is on. */
export function readBillingChoice(body: Record<string, unknown> | null, amount: number, einvoicing: boolean): { ok: true; choice: BillingChoice } | { ok: false; error: string } {
  const kind = body?.billing_kind ?? "standard";
  if (kind !== "standard" && kind !== "advance" && kind !== "progress" && kind !== "retention_release") return { ok: false, error: "Unknown billing kind" };
  const pct = Number(body?.retention_pct ?? 0);
  const adv = Number(body?.advance_recovered ?? 0);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return { ok: false, error: "Retention is a percentage between 0 and 100" };
  if (!Number.isFinite(adv) || adv < 0) return { ok: false, error: "The advance recovered cannot be negative" };
  if (kind !== "progress" && (pct > 0 || adv > 0)) return { ok: false, error: "Retention and advance recovery apply to a progress invoice" };
  if (einvoicing && (adv > 0 || kind === "retention_release")) return { ok: false, error: "With e-invoicing on, advance recovery and retention release are not available yet" };
  if (roundTo(amount * pct / 100, 2) + adv > amount) return { ok: false, error: "The deductions are more than the invoice" };
  return { ok: true, choice: { billing_kind: kind, retention_pct: pct, advance_recovered: roundTo(adv, 2) } };
}
