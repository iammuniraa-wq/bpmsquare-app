import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseFnError } from "../errors";
import { decimalsOf } from "../money";
import { invoiceFinance } from "../invoiceLink";
import { loadRuleset } from "./load/ruleset";
import { buildInvoice, invoiceKind } from "./build/invoice";
import { buildStock, type StockMovement } from "./build/stock";

// One document -> its ledger entry (design 6.1): load -> build -> fin_post. Every query is this tenant's only; the SQL
// functions check the tenant again. Returns what happened so the queue can record it.

export type PostResult = { entryId: string } | { skipped: string } | { error: string };
export type SourceRef = { type: "invoice" | "stock_document"; id: string; event: string; actorId?: string | null };

const INVOICE_COLS = "id, ref, account_id, entity_id, status, total, discount_type, discount_pct, discount_fixed, issued_at, created_at, due_date, einvoice_doc_type, original_invoice_id, currency";
const BILLING_COLS = ", billing_kind, retention_held, advance_recovered";

export async function postSource(admin: SupabaseClient, tenantId: string, src: SourceRef): Promise<PostResult> {
  if (src.type === "stock_document") return postStockDocument(admin, tenantId, src);
  return src.event === "cancel" ? cancelInvoice(admin, tenantId, src) : issueInvoice(admin, tenantId, src);
}

async function postStockDocument(admin: SupabaseClient, tenantId: string, src: SourceRef): Promise<PostResult> {
  const fin = await invoiceFinance(admin, tenantId);
  if (!fin.on || !fin.goLive || !fin.baseCurrency) return { skipped: "The books are not kept here" };
  const { data: doc, error } = await admin.from("stock_documents").select("id, ref, posting_date, source_type, source_id").eq("tenant_id", tenantId).eq("id", src.id).maybeSingle();
  if (error) return { error: error.message ?? "Could not read the stock document" };
  if (!doc) return { skipped: "The stock document no longer exists" };
  const d = doc as { id: string; ref: string; posting_date: string; source_type: string; source_id: string | null };
  const { data: moves, error: mErr } = await admin.from("stock_movements").select("movement_type, value, is_reversal").eq("tenant_id", tenantId).eq("document_id", d.id).order("line_no");
  if (mErr) return { error: mErr.message ?? "Could not read the stock movements" };
  // An issue to a project carries the project of its stock journal (design 7.2); the journal is read for this tenant only.
  let projectId: string | null = null;
  if (d.source_type === "journal" && d.source_id) {
    const { data: j } = await admin.from("stock_journals").select("contract_project_id").eq("tenant_id", tenantId).eq("id", d.source_id).maybeSingle();
    projectId = (j as { contract_project_id: string | null } | null)?.contract_project_id ?? null;
  }
  const set = await loadRuleset(admin, tenantId);
  const built = buildStock(d, (moves ?? []) as StockMovement[], set, { decimals: decimalsOf(fin.baseCurrency), goLive: fin.goLive, projectId });
  if ("skip" in built) return { skipped: built.skip };
  if ("error" in built) return built;
  const { data: entryId, error: postErr } = await admin.rpc("fin_post", {
    p_tenant: tenantId,
    p_header: {
      entry_date: d.posting_date, source_type: "stock_document", source_id: d.id, event: built.event, source_ref: d.ref,
      description: `Stock ${d.ref}`, currency: fin.baseCurrency, fx_rate: 1, via: "system", posted_by: src.actorId ?? null,
    },
    p_lines: built.lines, p_items: [], p_tax: [],
  });
  if (postErr) return { error: parseFnError(postErr)?.message ?? postErr.message };
  return { entryId: entryId as string };
}

async function issueInvoice(admin: SupabaseClient, tenantId: string, src: SourceRef): Promise<PostResult> {
  const fin = await invoiceFinance(admin, tenantId);
  if (!fin.on || !fin.goLive || !fin.baseCurrency) return { skipped: "The books are not kept here" };
  let { data: inv, error } = await admin.from("invoices").select(`${INVOICE_COLS}${BILLING_COLS}`).eq("id", src.id).eq("tenant_id", tenantId).maybeSingle();
  if (error && /billing_kind|retention_held|advance_recovered/.test(error.message ?? "")) {
    // A database without 0323: no contract billing columns yet.
    ({ data: inv, error } = await admin.from("invoices").select(INVOICE_COLS).eq("id", src.id).eq("tenant_id", tenantId).maybeSingle());
  }
  if (error && /einvoice_doc_type|original_invoice_id|currency/.test(error.message ?? "")) {
    // A database without the e-invoicing columns (0219) or without 0321: read the plain invoice.
    ({ data: inv, error } = await admin.from("invoices").select("id, ref, account_id, entity_id, status, total, discount_type, discount_pct, discount_fixed, issued_at, created_at, due_date").eq("id", src.id).eq("tenant_id", tenantId).maybeSingle());
  }
  if (error) return { error: error.message ?? "Could not read the invoice" };
  if (!inv) return { skipped: "The invoice no longer exists" };
  const { data: lines } = await admin.from("invoice_lines").select("*").eq("invoice_id", src.id).eq("tenant_id", tenantId).order("sl_no");
  const set = await loadRuleset(admin, tenantId);
  const built = buildInvoice({
    invoice: inv as never, lines: (lines ?? []) as never, vat: fin.vat,
    books: { go_live_date: fin.goLive, base_currency: fin.baseCurrency }, decimals: decimalsOf(fin.baseCurrency), actorId: src.actorId ?? null,
  }, set);
  if ("skip" in built) return { skipped: built.skip };
  if ("error" in built) return built;
  const { data: entryId, error: postErr } = await admin.rpc("fin_post", { p_tenant: tenantId, p_header: built.header, p_lines: built.lines, p_items: built.items, p_tax: built.tax });
  if (postErr) return { error: parseFnError(postErr)?.message ?? postErr.message };

  // A credit note settles its original invoice straight away, up to what that invoice still owes; the rest stays as credit.
  const row = inv as { id: string; original_invoice_id?: string | null; einvoice_doc_type?: string | null; issued_at: string | null; created_at: string };
  if (invoiceKind(row.einvoice_doc_type) === "credit_note" && row.original_invoice_id) {
    const [{ data: cn }, { data: orig }] = await Promise.all([
      admin.from("fin_open_items").select("id, open_amount").eq("tenant_id", tenantId).eq("doc_type", "credit_note").eq("doc_id", row.id).eq("status", "open").maybeSingle(),
      admin.from("fin_open_items").select("id, open_amount").eq("tenant_id", tenantId).in("doc_type", ["invoice", "debit_note"]).eq("doc_id", row.original_invoice_id).eq("status", "open").maybeSingle(),
    ]);
    const c = cn as { id: string; open_amount: number } | null;
    const o = orig as { id: string; open_amount: number } | null;
    if (c && o) {
      const amount = Math.min(-Number(c.open_amount), Number(o.open_amount));
      if (amount > 0) {
        const { error: aErr } = await admin.rpc("fin_allocate", { p_tenant: tenantId, p_debit_item: o.id, p_credit_item: c.id, p_amount: amount, p_date: (row.issued_at ?? row.created_at).slice(0, 10), p_user: src.actorId ?? null, p_fx: null });
        if (aErr) console.error("[finance] credit note allocation", aErr.message);
      }
    }
  }
  return { entryId: entryId as string };
}

async function cancelInvoice(admin: SupabaseClient, tenantId: string, src: SourceRef): Promise<PostResult> {
  const { data: entry } = await admin.from("fin_entries").select("id, reversed_by_id").eq("tenant_id", tenantId).eq("source_type", "invoice").eq("source_id", src.id)
    .is("reverses_id", null).order("posted_at", { ascending: false }).limit(1).maybeSingle();
  const e = entry as { id: string; reversed_by_id: string | null } | null;
  if (!e) return { skipped: "The invoice was never posted" };
  if (e.reversed_by_id) return { entryId: e.reversed_by_id };
  const { data, error } = await admin.rpc("fin_reverse", { p_tenant: tenantId, p_entry_id: e.id, p_date: new Date().toISOString().slice(0, 10), p_user: src.actorId ?? null, p_note: "Invoice cancelled" });
  if (error) return { error: parseFnError(error)?.message ?? error.message };
  return { entryId: data as string };
}
