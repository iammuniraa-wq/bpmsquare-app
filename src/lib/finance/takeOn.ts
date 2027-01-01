import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invoiceAmounts } from "@/lib/invoices/amounts";
import { roundTo } from "./money";

// "Bring in what is open" (design 8.5): every invoice issued before go-live that still has money owed on it, with the amount
// still owed worked out by the same helper as the invoice page. fin_takeon_invoices posts them once.

export type TakeOnItem = { invoice_id: string; ref: string; amount: number; due_date: string | null };

export async function openInvoicesBeforeGoLive(admin: SupabaseClient, tenantId: string, goLive: string, vat: boolean, decimals: number): Promise<TakeOnItem[]> {
  const { data } = await admin.from("invoices").select("id, ref, status, total, paid_amount, discount_type, discount_pct, discount_fixed, issued_at, created_at, due_date")
    .eq("tenant_id", tenantId).not("status", "in", "(draft,cancelled,paid)").lt("created_at", `${goLive}T23:59:59Z`).limit(5000);
  const invs = ((data ?? []) as { id: string; ref: string; total: number; paid_amount: number; issued_at: string | null; created_at: string; due_date: string | null; discount_type: string | null; discount_pct: number | null; discount_fixed: number | null }[])
    .filter((i) => (i.issued_at ?? i.created_at).slice(0, 10) < goLive);
  if (invs.length === 0) return [];
  const { data: done } = await admin.from("fin_open_items").select("doc_id").eq("tenant_id", tenantId).in("doc_type", ["invoice", "debit_note"]).neq("status", "void").in("doc_id", invs.map((i) => i.id));
  const taken = new Set(((done ?? []) as { doc_id: string }[]).map((d) => d.doc_id));
  const todo = invs.filter((i) => !taken.has(i.id));
  const lines = new Map<string, { amount: number; vat_category?: string | null; vat_rate?: number | null }[]>();
  if (vat) {
    for (let k = 0; k < todo.length; k += 200) {
      const ids = todo.slice(k, k + 200).map((i) => i.id);
      const { data: ls } = await admin.from("invoice_lines").select("invoice_id, amount, vat_category, vat_rate, vat_exemption_reason").eq("tenant_id", tenantId).in("invoice_id", ids);
      for (const l of (ls ?? []) as { invoice_id: string; amount: number }[]) lines.set(l.invoice_id, [...(lines.get(l.invoice_id) ?? []), l]);
    }
  }
  return todo.map((i) => {
    const a = invoiceAmounts(i, (lines.get(i.id) ?? []) as never, { vat });
    return { invoice_id: i.id, ref: i.ref, amount: roundTo(a.receivable - Number(i.paid_amount ?? 0), decimals), due_date: i.due_date };
  }).filter((i) => i.amount > 0);
}
