import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES, type TenantFeatures } from "@/lib/constants";
import { DOC_FEATURE, DOC_RANK, flowColumns, plannedNext, statusText, toneFor, type DocKind, type FlowColumn, type FlowDoc, type FlowTone } from "./flow";

// Walks the links between documents from one record and returns the chain the strip draws. Every query runs on the admin
// client and carries its own .eq("tenant_id", tenantId) (MULTI_TENANT_GUARDRAILS.md): a link that points at another
// workspace's row simply matches nothing. A table or column a database does not have yet reads as "no link", so the strip
// degrades instead of failing while a migration is pending on one instance.

type Row = Record<string, unknown>;
type Admin = SupabaseClient;

type KindSpec = {
  table: string;
  base: string;
  /** Link columns this kind holds. Asked for separately so a database without one still shows the box. */
  links: string;
  filter?: [string, string];
  doc: (r: Row) => { ref: string; status: string | null; amount: number | null; currency: string | null; tone: FlowTone; href: string | null; date: string | null };
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const day = (r: Row, ...cols: string[]) => { for (const c of cols) { const v = str(r[c]); if (v) return v; } return null; };

function plain(r: Row, ref: string, status: string | null, amount: number | null, href: string | null, dateCols: string[] = ["created_at"]) {
  return { ref, status: statusText(status), amount, currency: str(r.currency), tone: toneFor(status), href, date: day(r, ...dateCols) };
}

const SPEC: Record<DocKind, KindSpec> = {
  email: {
    table: "inbound_emails", base: "id, subject, received_at, status", links: "linked_object_type, linked_object_id",
    doc: (r) => ({ ref: str(r.subject) ?? "Customer email", status: null, amount: null, currency: null, tone: "done", href: ROUTES.inboxMessage(String(r.id)), date: day(r, "received_at") }),
  },
  lead: {
    table: "leads", base: "id, title, status, created_at", links: "",
    doc: (r) => plain(r, str(r.title) ?? "Lead", str(r.status), null, ROUTES.leads),
  },
  opportunity: {
    table: "opportunities", base: "id, ref, title, stage, outcome, amount, currency, created_at", links: "lead_id",
    doc: (r) => {
      const outcome = str(r.outcome);
      const decided = outcome && outcome !== "open" ? outcome : null;
      return { ref: str(r.ref) ?? str(r.title) ?? "Deal", status: statusText(decided ?? str(r.stage)), amount: num(r.amount), currency: str(r.currency), tone: decided ? toneFor(decided) : "open", href: ROUTES.pipelineDetail(String(r.id)), date: day(r, "created_at") };
    },
  },
  estimate: {
    table: "estimates", base: "id, ref, name, status, currency, created_at", links: "opportunity_id, standard_quote_id",
    doc: (r) => plain(r, str(r.ref) ?? str(r.name) ?? "Estimate", str(r.status), null, ROUTES.estimate(String(r.id))),
  },
  rfq: {
    table: "rfqs", base: "id, ref, title, status, created_at", links: "origin_type, origin_id",
    doc: (r) => plain(r, str(r.ref) ?? str(r.title) ?? "RFQ", str(r.status), null, ROUTES.rfq(String(r.id))),
  },
  standard_quote: {
    table: "standard_quotes", base: "id, ref, status, total, created_at", links: "opportunity_id, source_type, source_id",
    doc: (r) => plain(r, str(r.ref) ?? "Quote", str(r.status), num(r.total), ROUTES.standardQuote(String(r.id))),
  },
  quotation: {
    table: "quotes", base: "id, ref, status, outcome, total, created_at", links: "opportunity_id",
    doc: (r) => {
      const outcome = str(r.outcome);
      const s = outcome && outcome !== "open" ? outcome : str(r.status);
      return plain(r, str(r.ref) ?? "Quotation", s, num(r.total), ROUTES.quotation(String(r.id)));
    },
  },
  customer_po: {
    table: "customer_pos", base: "id, po_number, po_value, currency, po_date, created_at", links: "opportunity_id, standard_quote_id, source_email_id",
    doc: (r) => ({ ref: str(r.po_number) ?? "PO", status: null, amount: num(r.po_value), currency: str(r.currency), tone: "done", href: str(r.opportunity_id) ? ROUTES.pipelineDetail(String(r.opportunity_id)) : null, date: day(r, "po_date", "created_at") }),
  },
  sales_order: {
    table: "sales_orders", base: "id, ref, status, status_label, spine, total, currency, created_at", links: "opportunity_id, source_type, source_id, customer_po",
    doc: (r) => {
      const status = str(r.status);
      const spine = str(r.spine);
      const tone: FlowTone = status === "cancelled" || spine === "cancelled" ? "bad" : spine === "completed" ? "done" : "open";
      return { ref: str(r.ref) ?? "Order", status: str(r.status_label) ?? statusText(status === "draft" ? "draft" : spine ?? status), amount: num(r.total), currency: str(r.currency), tone, href: ROUTES.salesOrder(String(r.id)), date: day(r, "created_at") };
    },
  },
  contract_project: {
    table: "contract_projects", base: "id, ref, name, status, contract_value, currency, created_at", links: "source_opportunity_id, source_type, source_id",
    doc: (r) => plain(r, str(r.ref) ?? str(r.name) ?? "Project", str(r.status), num(r.contract_value), ROUTES.contractProject(String(r.id))),
  },
  purchase_order: {
    table: "purchase_orders", base: "id, ref, status, total, created_at", links: "rfq_id, quote_id, standard_quote_id",
    doc: (r) => plain(r, str(r.ref) ?? "PO", str(r.status), num(r.total), ROUTES.purchaseOrder(String(r.id))),
  },
  goods_receipt: {
    table: "goods_receipts", base: "id, ref, status, received_date, created_at", links: "purchase_order_id, delivery_id",
    doc: (r) => plain(r, str(r.ref) ?? "Receipt", str(r.status), null, ROUTES.logisticsReceipt(String(r.id)), ["received_date", "created_at"]),
  },
  // A delivery made here; "delivery" below is one the ERP reported.
  shipment: {
    table: "deliveries", base: "id, ref, status, created_at", links: "sales_order_id, goods_receipt_id",
    doc: (r) => plain(r, str(r.ref) ?? "Delivery", str(r.status), null, ROUTES.logisticsDelivery(String(r.id))),
  },
  delivery: {
    table: "erp_documents", base: "id, kind, erp_number, raw_ref, doc_date, amount, currency, status, created_at", links: "order_id", filter: ["kind", "delivery"],
    doc: (r) => plain(r, str(r.erp_number) ?? str(r.raw_ref) ?? "Delivery", str(r.status), num(r.amount), null, ["doc_date", "created_at"]),
  },
  erp_invoice: {
    table: "erp_documents", base: "id, kind, erp_number, raw_ref, doc_date, amount, currency, status, created_at", links: "order_id", filter: ["kind", "invoice"],
    doc: (r) => plain(r, str(r.erp_number) ?? str(r.raw_ref) ?? "Invoice", str(r.status), num(r.amount), null, ["doc_date", "created_at"]),
  },
  invoice: {
    table: "invoices", base: "id, ref, status, total, created_at", links: "quote_id, standard_quote_id",
    doc: (r) => plain(r, str(r.ref) ?? "Invoice", str(r.status), num(r.total), ROUTES.invoice(String(r.id))),
  },
  supplier_bill: {
    table: "supplier_bills", base: "id, ref, status, total, created_at", links: "purchase_order_id",
    doc: (r) => plain(r, str(r.ref) ?? "Bill", str(r.status), num(r.total), ROUTES.supplierBill(String(r.id))),
  },
  payment: {
    table: "fin_payments", base: "id, ref, status, amount, created_at", links: "source_type, source_id",
    doc: (r) => plain(r, str(r.ref) ?? "Payment", str(r.status), num(r.amount), ROUTES.financePayment(String(r.id))),
  },
};

/**
 * A column on `holder` that points at `target`. `holderAfter` says which way the business ran: true when the holder came
 * after the target (a quote made from a deal), false when it came before (an estimate that produced a quote).
 * `typeCol`/`typeVal` narrow a polymorphic source column to one target kind.
 */
type Relation = { holder: DocKind; col: string; target: DocKind; holderAfter: boolean; typeCol?: string; typeVal?: string };

const poly = (holder: DocKind, typeCol: string, idCol: string, map: Record<string, DocKind>, holderAfter = true): Relation[] =>
  Object.entries(map).map(([typeVal, target]) => ({ holder, col: idCol, target, holderAfter, typeCol, typeVal }));

export const RELATIONS: Relation[] = [
  { holder: "opportunity", col: "lead_id", target: "lead", holderAfter: true },
  { holder: "estimate", col: "opportunity_id", target: "opportunity", holderAfter: true },
  { holder: "estimate", col: "standard_quote_id", target: "standard_quote", holderAfter: false },
  ...poly("rfq", "origin_type", "origin_id", { opportunity: "opportunity", standard_quote: "standard_quote", quote: "quotation" }),
  { holder: "standard_quote", col: "opportunity_id", target: "opportunity", holderAfter: true },
  ...poly("standard_quote", "source_type", "source_id", { email: "email", estimate: "estimate", lead: "lead", standard_quote: "standard_quote", quotation: "quotation", project: "contract_project" }),
  { holder: "quotation", col: "opportunity_id", target: "opportunity", holderAfter: true },
  { holder: "customer_po", col: "opportunity_id", target: "opportunity", holderAfter: true },
  { holder: "customer_po", col: "standard_quote_id", target: "standard_quote", holderAfter: true },
  { holder: "customer_po", col: "source_email_id", target: "email", holderAfter: true },
  { holder: "sales_order", col: "opportunity_id", target: "opportunity", holderAfter: true },
  ...poly("sales_order", "source_type", "source_id", { standard_quote: "standard_quote", quotation: "quotation", lead: "lead", email: "email", order: "sales_order" }),
  { holder: "contract_project", col: "source_opportunity_id", target: "opportunity", holderAfter: true },
  ...poly("contract_project", "source_type", "source_id", { standard_quote: "standard_quote", quotation: "quotation", estimate: "estimate" }),
  { holder: "purchase_order", col: "rfq_id", target: "rfq", holderAfter: true },
  { holder: "purchase_order", col: "quote_id", target: "quotation", holderAfter: true },
  { holder: "purchase_order", col: "standard_quote_id", target: "standard_quote", holderAfter: true },
  { holder: "delivery", col: "order_id", target: "sales_order", holderAfter: true },
  { holder: "shipment", col: "sales_order_id", target: "sales_order", holderAfter: true },
  { holder: "goods_receipt", col: "purchase_order_id", target: "purchase_order", holderAfter: true },
  { holder: "shipment", col: "goods_receipt_id", target: "goods_receipt", holderAfter: true },
  { holder: "goods_receipt", col: "delivery_id", target: "shipment", holderAfter: true },
  { holder: "erp_invoice", col: "order_id", target: "sales_order", holderAfter: true },
  { holder: "invoice", col: "quote_id", target: "quotation", holderAfter: true },
  { holder: "invoice", col: "standard_quote_id", target: "standard_quote", holderAfter: true },
  { holder: "supplier_bill", col: "purchase_order_id", target: "purchase_order", holderAfter: true },
  ...poly("payment", "source_type", "source_id", { invoice: "invoice", supplier_bill: "supplier_bill" }),
  ...poly("email", "linked_object_type", "linked_object_id", { standard_quotes: "standard_quote", estimates: "estimate", leads: "lead", opportunities: "opportunity" }, false),
];

/** Link tables: a row joins an earlier document (`before`) to a later one (`after`). */
type LinkTable = { table: string; beforeCol: string; before: DocKind; afterCol: string; after: DocKind; filter?: [string, string] };
const LINK_TABLES: LinkTable[] = [
  // Read as a link, not as an invoice column, so the invoice strip still works where 0301 is not applied yet.
  { table: "invoices", beforeCol: "sales_order_id", before: "sales_order", afterCol: "id", after: "invoice" },
  { table: "opportunity_tenders", beforeCol: "source_email_id", before: "email", afterCol: "opportunity_id", after: "opportunity" },
  { table: "record_sources", beforeCol: "source_email_id", before: "email", afterCol: "object_id", after: "standard_quote", filter: ["object_type", "standard_quotes"] },
  { table: "record_sources", beforeCol: "source_email_id", before: "email", afterCol: "object_id", after: "estimate", filter: ["object_type", "estimates"] },
  { table: "record_sources", beforeCol: "source_email_id", before: "email", afterCol: "object_id", after: "lead", filter: ["object_type", "leads"] },
];

const MAX_DOCS = 40;
const MAX_ROUNDS = 6;
type Mode = "start" | "up" | "down";
type Found = { kind: DocKind; id: string; row: Row | null; mode: Mode };
const keyOf = (kind: DocKind, id: string) => `${kind}:${id}`;
const wantsUp = (f: Found) => f.mode === "start" || f.mode === "up";
// Going up stops widening at the deal: from a quote you see the deal's other quotes, but a lead or an email does not pull
// in every other deal it ever started.
const wantsDown = (f: Found) => f.mode === "start" || f.mode === "down" || (f.mode === "up" && DOC_RANK[f.kind] >= DOC_RANK.opportunity);

async function select(admin: Admin, spec: KindSpec, tenantId: string, col: string, ids: string[], extra?: [string, string]): Promise<Row[]> {
  if (ids.length === 0) return [];
  const run = async (cols: string) => {
    let q = admin.from(spec.table).select(cols).eq("tenant_id", tenantId).in(col, ids);
    if (spec.filter) q = q.eq(spec.filter[0], spec.filter[1]);
    if (extra) q = q.eq(extra[0], extra[1]);
    const { data, error } = await q.limit(MAX_DOCS);
    return error ? null : ((data ?? []) as unknown as Row[]);
  };
  const full = spec.links ? await run(`${spec.base}, ${spec.links}`) : await run(spec.base);
  return full ?? (spec.links ? (await run(spec.base)) ?? [] : []);
}

/** Every document linked to the record, near or far, within this workspace. */
export async function walkDocumentFlow(admin: Admin, tenantId: string, start: { kind: DocKind; id: string }): Promise<FlowDoc[]> {
  const found = new Map<string, Found>();
  found.set(keyOf(start.kind, start.id), { kind: start.kind, id: start.id, row: null, mode: "start" });
  let frontier = [...found.values()];

  const add = (kind: DocKind, id: string | null, mode: Mode, row: Row | null, next: Found[]) => {
    if (!id || found.size >= MAX_DOCS) return;
    const k = keyOf(kind, id);
    const had = found.get(k);
    if (had) { if (!had.row && row) had.row = row; return; }
    const f: Found = { kind, id, row, mode };
    found.set(k, f);
    next.push(f);
  };

  for (let round = 0; round < MAX_ROUNDS && frontier.length > 0; round++) {
    // 1. Rows for the frontier that arrived without one, one query per kind.
    const missing = new Map<DocKind, string[]>();
    for (const f of frontier) if (!f.row) missing.set(f.kind, [...(missing.get(f.kind) ?? []), f.id]);
    await Promise.all([...missing.entries()].map(async ([kind, ids]) => {
      for (const r of await select(admin, SPEC[kind], tenantId, "id", ids)) {
        const f = found.get(keyOf(kind, String(r.id)));
        if (f) f.row = r;
      }
    }));
    const live = frontier.filter((f) => f.row);
    const next: Found[] = [];

    // 2. Links the frontier rows hold themselves.
    for (const f of live) {
      for (const rel of RELATIONS) {
        if (rel.holder !== f.kind) continue;
        if (rel.typeCol && f.row![rel.typeCol] !== rel.typeVal) continue;
        const target = str(f.row![rel.col]);
        if (rel.holderAfter ? wantsUp(f) : wantsDown(f)) add(rel.target, target, rel.holderAfter ? "up" : "down", null, next);
      }
    }

    // 3. Rows elsewhere that point at the frontier, one query per relation.
    const byKind = (pred: (f: Found) => boolean) => {
      const m = new Map<DocKind, string[]>();
      for (const f of live) if (pred(f)) m.set(f.kind, [...(m.get(f.kind) ?? []), f.id]);
      return m;
    };
    const down = byKind(wantsDown);
    const up = byKind(wantsUp);
    await Promise.all(RELATIONS.map(async (rel) => {
      const ids = (rel.holderAfter ? down : up).get(rel.target) ?? [];
      if (ids.length === 0) return;
      const rows = await select(admin, SPEC[rel.holder], tenantId, rel.col, ids, rel.typeCol ? [rel.typeCol, rel.typeVal!] : undefined);
      for (const r of rows) add(rel.holder, str(r.id), rel.holderAfter ? "down" : "up", r, next);
    }));
    await Promise.all(LINK_TABLES.map(async (lt) => {
      const run = async (col: string, ids: string[], other: string) => {
        let q = admin.from(lt.table).select(`${col}, ${other}`).eq("tenant_id", tenantId).in(col, ids);
        if (lt.filter) q = q.eq(lt.filter[0], lt.filter[1]);
        const { data, error } = await q.limit(MAX_DOCS);
        return error ? [] : ((data ?? []) as unknown as Row[]);
      };
      const afterIds = up.get(lt.after) ?? [];
      if (afterIds.length) for (const r of await run(lt.afterCol, afterIds, lt.beforeCol)) add(lt.before, str(r[lt.beforeCol]), "up", null, next);
      const beforeIds = down.get(lt.before) ?? [];
      if (beforeIds.length) for (const r of await run(lt.beforeCol, beforeIds, lt.afterCol)) add(lt.after, str(r[lt.afterCol]), "down", null, next);
    }));

    // 4. A sales order keeps the customer's PO number as text; the PO record sits on the same deal.
    await Promise.all(live.map(async (f) => {
      const opp = str(f.row!.opportunity_id);
      if (!opp) return;
      if (f.kind === "customer_po" && wantsDown(f) && str(f.row!.po_number)) {
        const rows = await select(admin, SPEC.sales_order, tenantId, "opportunity_id", [opp], ["customer_po", String(f.row!.po_number)]);
        for (const r of rows) add("sales_order", str(r.id), "down", r, next);
      }
      if (f.kind === "sales_order" && wantsUp(f) && str(f.row!.customer_po)) {
        const rows = await select(admin, SPEC.customer_po, tenantId, "opportunity_id", [opp], ["po_number", String(f.row!.customer_po)]);
        for (const r of rows) add("customer_po", str(r.id), "up", r, next);
      }
    }));

    frontier = next;
  }

  // Rows still missing (found in the last round) are fetched once so their boxes can be named.
  const late = new Map<DocKind, string[]>();
  for (const f of found.values()) if (!f.row) late.set(f.kind, [...(late.get(f.kind) ?? []), f.id]);
  await Promise.all([...late.entries()].map(async ([kind, ids]) => {
    for (const r of await select(admin, SPEC[kind], tenantId, "id", ids)) {
      const f = found.get(keyOf(kind, String(r.id)));
      if (f) f.row = r;
    }
  }));

  const docs: FlowDoc[] = [];
  for (const f of found.values()) {
    if (!f.row) continue;
    docs.push({ key: keyOf(f.kind, f.id), kind: f.kind, id: f.id, ...SPEC[f.kind].doc(f.row), current: f.mode === "start" });
  }
  return docs;
}

export type DocumentFlowData = { columns: FlowColumn[]; count: number };

/** The strip for one record: only kinds whose module this workspace has, and nothing at all when the record stands alone. */
export async function buildDocumentFlow(admin: Admin, tenantId: string, features: Partial<TenantFeatures> | null | undefined, start: { kind: DocKind; id: string }): Promise<DocumentFlowData | null> {
  const f = (features ?? {}) as Partial<Record<keyof TenantFeatures, unknown>>;
  const docs = (await walkDocumentFlow(admin, tenantId, start)).filter((d) => d.current || f[DOC_FEATURE[d.kind]] === true);
  if (!docs.some((d) => d.current)) return null;
  const planned = plannedNext(docs, f);
  if (docs.length < 2 && !planned) return null;
  return { columns: flowColumns(docs, planned), count: docs.length };
}
