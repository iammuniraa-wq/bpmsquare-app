import type { TenantFeatures } from "@/lib/constants";

// The document flow strip (docs/design/document-flow-mockup.html): every transaction record shows where it came from and
// what came after it, as one chain of columns ordered by business stage. Pure on purpose (no database), so the column
// grouping, the planned next step and the folded one-line text are unit-tested without a server.

export const DOC_KINDS = [
  "email", "lead", "opportunity", "estimate", "rfq", "standard_quote", "quotation", "customer_po",
  "sales_order", "contract_project", "purchase_order", "goods_receipt", "shipment", "delivery", "erp_invoice", "invoice", "supplier_bill", "payment",
] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const DOC_LABEL: Record<DocKind, string> = {
  email: "Email", lead: "Lead", opportunity: "Deal", estimate: "Estimate", rfq: "RFQ", standard_quote: "Standard quote",
  quotation: "Quotation", customer_po: "Customer PO", sales_order: "Sales order", contract_project: "Project",
  purchase_order: "Purchase order", goods_receipt: "Goods receipt", shipment: "Delivery", delivery: "Delivery", erp_invoice: "Invoice (ERP)", invoice: "Invoice",
  supplier_bill: "Supplier bill", payment: "Payment",
};

/** Column order on the strip: the stage of the business each kind belongs to. Kinds with the same rank share a column. */
export const DOC_RANK: Record<DocKind, number> = {
  email: 0, lead: 1, opportunity: 2, estimate: 3, rfq: 3, standard_quote: 4, quotation: 4, customer_po: 5,
  sales_order: 6, contract_project: 6, purchase_order: 7, goods_receipt: 7, shipment: 7, delivery: 7, erp_invoice: 8, invoice: 8, supplier_bill: 8, payment: 9,
};

/** The module that owns each kind: a box for a module the workspace does not have is never drawn. */
export const DOC_FEATURE: Record<DocKind, keyof TenantFeatures> = {
  email: "inbox", lead: "leads", opportunity: "pipeline", estimate: "estimator", rfq: "rfq", standard_quote: "standard_quotes",
  quotation: "quotations", customer_po: "pipeline", sales_order: "sales_orders", contract_project: "contract_projects",
  purchase_order: "purchasing", goods_receipt: "logistics", shipment: "logistics", delivery: "sales_orders", erp_invoice: "sales_orders", invoice: "invoices",
  supplier_bill: "finance", payment: "finance",
};

export type FlowTone = "done" | "open" | "bad" | "neutral";

export type FlowDoc = {
  key: string;
  kind: DocKind;
  id: string;
  ref: string;
  status: string | null;
  amount: number | null;
  currency: string | null;
  tone: FlowTone;
  href: string | null;
  date: string | null;
  current?: boolean;
  /** Filled by the server in the workspace's currency format, so the client never needs the currency tables. */
  amountText?: string | null;
};

export type FlowColumn = { rank: number; docs: FlowDoc[]; planned?: { kind: DocKind; label: string } };

/** What a person can do with a box beyond the first few of a column. */
export const COLUMN_VISIBLE = 3;

const humanize = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
export const statusText = (s: string | null | undefined): string | null => (s && s.trim() ? humanize(s.trim()) : null);

const BAD = new Set(["lost", "dropped", "rejected", "cancelled", "canceled", "expired", "closed_lost", "spam"]);
const DONE = new Set(["won", "accepted", "approved", "paid", "completed", "received", "awarded", "confirmed", "delivered", "handled", "converted", "po_received", "closed", "quoted", "replied", "invoiced"]);
export function toneFor(status: string | null | undefined): FlowTone {
  const s = (status ?? "").toLowerCase().trim();
  if (!s) return "neutral";
  if (BAD.has(s)) return "bad";
  if (DONE.has(s)) return "done";
  return "open";
}

/** The next step that has not happened yet, drawn as one dashed box after the furthest column. None once the chain was
 *  lost or cancelled, and none for a module the workspace does not have. */
export function plannedNext(docs: FlowDoc[], features: Partial<Record<keyof TenantFeatures, unknown>>): DocKind | null {
  if (docs.length === 0) return null;
  const on = (k: DocKind) => features[DOC_FEATURE[k]] === true;
  const has = (k: DocKind) => docs.some((d) => d.kind === k);
  const deal = docs.find((d) => d.kind === "opportunity");
  if (deal && deal.tone === "bad") return null;
  const furthest = Math.max(...docs.map((d) => DOC_RANK[d.kind]));
  const top = docs.filter((d) => DOC_RANK[d.kind] === furthest);
  if (top.every((d) => d.tone === "bad")) return null;
  if (has("invoice") || has("erp_invoice")) return null;
  if (has("sales_order")) return on("sales_order") || on("invoice") ? "invoice" : null;
  if (furthest >= DOC_RANK.standard_quote) {
    if (on("sales_order")) return "sales_order";
    return on("invoice") ? "invoice" : null;
  }
  if (furthest === DOC_RANK.opportunity) {
    if (on("standard_quote")) return "standard_quote";
    return on("quotation") ? "quotation" : null;
  }
  return null;
}

/** Groups the documents into stage columns: the record itself first in its column, then newest first. */
export function flowColumns(docs: FlowDoc[], planned: DocKind | null): FlowColumn[] {
  const byRank = new Map<number, FlowDoc[]>();
  for (const d of docs) {
    const r = DOC_RANK[d.kind];
    byRank.set(r, [...(byRank.get(r) ?? []), d]);
  }
  const cols: FlowColumn[] = [...byRank.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rank, list]) => ({
      rank,
      docs: [...list].sort((a, b) => (a.current ? -1 : b.current ? 1 : (b.date ?? "").localeCompare(a.date ?? ""))),
    }));
  if (planned) cols.push({ rank: DOC_RANK[planned], docs: [], planned: { kind: planned, label: DOC_LABEL[planned] } });
  return cols;
}

/** The folded strip: one line, one name per column ("Email › Deal OPP-0002 › SQ-0031 › Invoice not yet"). */
export function compactChain(cols: FlowColumn[]): { text: string; current: boolean; href: string | null }[] {
  return cols.map((c) => {
    if (c.planned) return { text: `${c.planned.label} not yet`, current: false, href: null };
    const d = c.docs[0];
    const more = c.docs.length > 1 ? ` +${c.docs.length - 1}` : "";
    return { text: `${DOC_LABEL[d.kind]} ${d.ref}${more}`.trim(), current: !!d.current, href: d.current ? null : d.href };
  });
}
