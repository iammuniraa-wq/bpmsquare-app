import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { einvoicingOn, lineVatEnabled } from "@/lib/einvoicing/gate";
import type { TenantConfig, TenantFeatures } from "@/lib/constants";
import { isSchemaPending } from "@/lib/marketing/pending";
import { schemeRate, type VatScheme } from "./vat/schemes";

// How Finance meets the invoices (design 7, 8.1): whether this workspace keeps its books here, and whether its invoices carry
// VAT. Read with the service role for this tenant only; a database without 0320 answers "off", so every invoice screen and
// route behaves exactly as before.

export type InvoiceFinance = { on: boolean; vat: boolean; einvoicing: boolean; goLive: string | null; baseCurrency: string | null; vatRate: number };

export async function invoiceFinance(admin: SupabaseClient, tenantId: string): Promise<InvoiceFinance> {
  const { data: t } = await admin.from("tenants").select("features, config").eq("id", tenantId).maybeSingle();
  const features = ((t as { features?: Partial<TenantFeatures> } | null)?.features ?? {}) as Partial<TenantFeatures>;
  const config = ((t as { config?: Partial<TenantConfig> } | null)?.config ?? {}) as Partial<TenantConfig>;
  const einvoicing = einvoicingOn(features, config);
  if (features.finance !== true) return { on: false, vat: einvoicing, einvoicing, goLive: null, baseCurrency: null, vatRate: 0 };
  const { data, error } = await admin.from("fin_books").select("status, owner, vat_scheme, go_live_date, base_currency").eq("tenant_id", tenantId).maybeSingle();
  if (error && !isSchemaPending(error)) console.error("[finance] books", error.message);
  const b = data as { status: string; owner: string; vat_scheme: string; go_live_date: string; base_currency: string } | null;
  const on = !!b && b.status === "active" && b.owner === "bpmsquare";
  return {
    on, vat: lineVatEnabled(features, config, on && b!.vat_scheme !== "none"), einvoicing, goLive: on ? b!.go_live_date : null,
    baseCurrency: on ? b!.base_currency : null, vatRate: on ? schemeRate(b!.vat_scheme as VatScheme) : 0,
  };
}

/** The VAT a new invoice line gets in a Finance workspace without e-invoicing: standard rated at the scheme's rate. */
export const financeLineVat = (fin: InvoiceFinance) => ({ vat_category: "S" as const, vat_rate: fin.vatRate, vat_exemption_reason: null });

/** The Finance answer for the invoice routes: line VAT on or off, and the default a new line gets. */
export async function lineVatFor(admin: SupabaseClient, tenantId: string, einvoicing: boolean, einvDefault: () => { vat_category: "S"; vat_rate: number; vat_exemption_reason: null }) {
  if (einvoicing) return { on: true, fallback: einvDefault() };
  const fin = await invoiceFinance(admin, tenantId);
  return { on: fin.vat, fallback: financeLineVat(fin) };
}

export type InvoicePosting = { entry: { id: string; ref: string; reversed: boolean } | null; queue: { status: string; error: string | null } | null; openAmount: number | null };

/** Where one invoice stands in the books: its issue entry, its queue row, what is still open on it. Tenant-scoped. */
export async function invoicePosting(admin: SupabaseClient, tenantId: string, invoiceId: string): Promise<InvoicePosting> {
  const [{ data: e }, { data: q }, { data: o }] = await Promise.all([
    admin.from("fin_entries").select("id, ref, reversed_by_id, event").eq("tenant_id", tenantId).eq("source_type", "invoice").eq("source_id", invoiceId).in("event", ["invoice.issue", "credit_note.issue"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("fin_queue").select("status, error, event").eq("tenant_id", tenantId).eq("source_type", "invoice").eq("source_id", invoiceId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("fin_open_items").select("open_amount").eq("tenant_id", tenantId).eq("doc_id", invoiceId).in("doc_type", ["invoice", "credit_note", "debit_note"]).neq("status", "void").limit(1).maybeSingle(),
  ]);
  const entry = e as { id: string; ref: string; reversed_by_id: string | null } | null;
  const queue = q as { status: string; error: string | null } | null;
  return {
    entry: entry ? { id: entry.id, ref: entry.ref, reversed: !!entry.reversed_by_id } : null,
    queue: queue ? { status: queue.status, error: queue.error } : null,
    openAmount: o ? Number((o as { open_amount: number }).open_amount) : null,
  };
}
