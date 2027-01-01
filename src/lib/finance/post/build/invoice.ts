import { invoiceAmounts, type AmountsLine } from "@/lib/invoices/amounts";
import { linesFor, type Amount, type EntryLine, type Ruleset } from "../engine";
import { roundTo } from "../../money";

// Invoice, debit note and credit note -> one ledger entry (design 6.2). Pure: the loader gives the snapshot, the dispatcher
// posts what comes back. The amounts are the ones the invoice page and PDF show (invoiceAmounts), so the ledger equals the
// printed document to the last unit.

export type InvoiceSnapshot = {
  invoice: {
    id: string; ref: string; account_id: string; entity_id: string | null; status: string; total: number | null;
    discount_type?: string | null; discount_pct?: number | null; discount_fixed?: number | null;
    issued_at: string | null; created_at: string; due_date: string | null;
    einvoice_doc_type?: string | null; original_invoice_id?: string | null; currency?: string | null;
    billing_kind?: string | null; retention_held?: number | null; advance_recovered?: number | null;
  };
  lines: (AmountsLine & { description?: string | null })[];
  vat: boolean;
  books: { go_live_date: string; base_currency: string };
  decimals: number;
  actorId: string | null;
};

export type BuiltEntry = {
  event: string;
  header: Record<string, unknown>;
  lines: EntryLine[];
  items: Record<string, unknown>[];
  tax: Record<string, unknown>[];
};

/** Up to this many invoice lines keep a revenue line each (drill-down); above it like lines are summed. */
export const OWN_LINE_LIMIT = 50;

export type BillingKind = "standard" | "advance" | "progress" | "retention_release";
export const BILLING_EVENT: Record<BillingKind, string> = {
  standard: "invoice.issue", advance: "invoice.issue.advance", progress: "invoice.issue.progress", retention_release: "invoice.issue.retention",
};
export const billingKind = (v: string | null | undefined): BillingKind =>
  v === "advance" || v === "progress" || v === "retention_release" ? v : "standard";

export const invoiceKind = (docType: string | null | undefined): "invoice" | "credit_note" | "debit_note" =>
  docType === "credit_note" ? "credit_note" : docType === "debit_note" ? "debit_note" : "invoice";

export function buildInvoice(s: InvoiceSnapshot, set: Ruleset): BuiltEntry | { skip: string } | { error: string } {
  const inv = s.invoice;
  if (inv.status === "draft" || inv.status === "cancelled") return { skip: `The invoice is ${inv.status}` };
  if (inv.currency && inv.currency !== s.books.base_currency) return { error: `Invoices in ${inv.currency} post once currencies are switched on` };
  const date = (inv.issued_at ?? inv.created_at).slice(0, 10);
  if (date < s.books.go_live_date) return { skip: "Issued before the books started: bring it in with the open invoices" };

  const kind = invoiceKind(inv.einvoice_doc_type);
  // Contract billing (design 6.2) applies to invoices only; a credit or debit note posts as before whatever it carries.
  const billing = kind === "invoice" ? billingKind(inv.billing_kind) : "standard";
  const event = kind === "credit_note" ? "credit_note.issue" : BILLING_EVENT[billing];
  const a = invoiceAmounts(billing === "progress" ? inv : { ...inv, retention_held: 0, advance_recovered: 0 }, s.lines, { vat: s.vat });
  const d = s.decimals;
  const receivable = roundTo(a.receivable, d);
  if (receivable === 0) return { skip: "Nothing to post: the invoice is zero" };
  if (receivable < 0) return { error: "The deductions are more than the invoice" };
  const party = { type: "account" as const, id: inv.account_id };
  const facts = { entity_id: inv.entity_id, billing_kind: billing };

  const amounts: Amount[] = [{ key: "receivable", value: receivable, party, facts }];
  if (billing === "retention_release") {
    // Releasing retention is not a new supply: no revenue and no VAT, only the retention moves to what the customer owes.
    if (roundTo(a.vat, d) !== 0) return { error: "A retention release carries no VAT: set its lines to out of scope" };
    amounts.push({ key: "released", value: receivable, facts });
  }
  if (billing === "progress") {
    amounts.push({ key: "retention", value: roundTo(a.retention, d), facts }, { key: "advance_recovered", value: roundTo(a.advanceRecovered, d), facts });
  }
  const revenueKey = billing === "progress" ? "work_value" : "taxable";
  const lineSum = roundTo(a.perLine.reduce((x, y) => x + y, 0), d);
  const own = s.lines.length <= OWN_LINE_LIMIT;
  if (billing === "retention_release") {
    // nothing more: the release line above balances the receivable
  } else if (s.lines.length > 0 && (s.vat || Math.abs(lineSum - roundTo(a.taxable, d)) < 0.005)) {
    s.lines.forEach((l, i) => {
      amounts.push({
        key: revenueKey, value: a.perLine[i] ?? 0, ownLine: own, description: l.description ? l.description.slice(0, 200) : null,
        facts: { ...facts, vat_category: s.vat ? (l.vat_category ?? null) : null },
      });
    });
  } else {
    // A document whose stored total is not the sum of its lines (an invoice made with a total only): one revenue line.
    amounts.push({ key: revenueKey, value: a.taxable, facts });
  }
  if (s.vat && billing !== "retention_release") for (const g of a.groups) if (g.vat !== 0) amounts.push({ key: "vat", value: g.vat, facts: { ...facts, vat_category: g.category } });

  const built = linesFor(event, amounts, set, d);
  if ("error" in built) return built;

  const sign = kind === "credit_note" ? -1 : 1;
  const items = [{
    control: "ar", party_type: "account", party_id: inv.account_id, doc_type: kind, doc_id: inv.id, doc_ref: inv.ref, doc_date: date,
    due_date: (inv.due_date ?? date).slice(0, 10), currency: s.books.base_currency, amount: sign * receivable, amount_base: sign * receivable,
  }];
  const tax = s.vat && billing !== "retention_release" ? a.groups.filter((g) => g.category).map((g) => ({
    direction: "output", category: g.category, rate: g.rate ?? 0, treatment: "domestic",
    taxable_base: sign * roundTo(g.taxable, d), vat_base: sign * roundTo(g.vat, d),
    doc_type: kind, doc_id: inv.id, doc_ref: inv.ref, party_type: "account", party_id: inv.account_id, entity_id: inv.entity_id,
  })) : [];
  const label = kind === "credit_note" ? "Credit note" : kind === "debit_note" ? "Debit note" : "Invoice";
  return {
    event,
    header: {
      entry_date: date, source_type: "invoice", source_id: inv.id, event, source_ref: inv.ref, description: `${label} ${inv.ref}`,
      entity_id: inv.entity_id, currency: s.books.base_currency, fx_rate: 1, via: "system", posted_by: s.actorId,
    },
    lines: built.lines, items, tax,
  };
}
