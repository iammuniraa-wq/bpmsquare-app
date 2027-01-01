import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logChange } from "@/lib/changeLog";
import { decimalsOf, roundTo } from "./money";
import { billMatch, matchLine, type LineMatch, type MatchTolerance } from "./match";
import { billTotals, buildBill, receivedCosts, type BillIn, type BillLineIn } from "./post/build/bill";
import { clearedFromGrni, receivedOnGrni } from "./grni";
import { drainQuietly } from "./post/queue";
import { loadRuleset } from "./post/load/ruleset";
import { invoiceFinance } from "./invoiceLink";
import { parseFnError } from "./errors";
import { isDate, isUuid } from "./server";
import { tenantEntities } from "./journalServer";
import type { FinBooks } from "./types";

// Supplier bills (design 9): drafts are written here with the service role after every foreign id is checked against the
// tenant; posting is fin_post_bill. Nothing here trusts an id from the body without its own tenant-scoped lookup.

export type BillRow = {
  id: string; ref: string; kind: "bill" | "credit"; supplier_id: string; supplier_ref: string | null; bill_date: string; due_date: string | null;
  purchase_order_id: string | null; original_bill_id: string | null; entity_id: string | null; currency: string; vat_treatment: BillIn["vat_treatment"];
  status: string; match_status: string; net: number; vat: number; total: number; entry_id: string | null; source_type: string | null; source_id: string | null;
  note: string | null; created_by: string | null; posted_at: string | null; override_note: string | null; custom_data: Record<string, unknown> | null; created_at: string;
};
export type BillLineRow = BillLineIn & {
  id: string; line_no: number; purchase_order_line_id: string | null; product_id: string | null; qty: number; uom: string | null; rate: number;
  match: LineMatch; received_cost: number | null;
};

export const BILL_COLS = "id, ref, kind, supplier_id, supplier_ref, bill_date, due_date, purchase_order_id, original_bill_id, entity_id, currency, vat_treatment, status, match_status, net, vat, total, entry_id, source_type, source_id, note, created_by, posted_at, override_note, custom_data, created_at";
export const LINE_COLS = "id, line_no, purchase_order_line_id, product_id, description, qty, uom, rate, amount, vat_category, vat_rate, expense_account_id, cost_centre_id, project_id, match, received_cost";

type Fail = { ok: false; status: number; error: string };
const fail = (error: string, status = 422): Fail => ({ ok: false, status, error });
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const TREATMENTS = ["domestic", "import_customs", "reverse_charge"] as const;
const CATS = ["S", "Z", "E", "O"] as const;

/** What has been received and billed per order line, for the lines of one purchase order (this tenant only). */
export async function orderLineFacts(admin: SupabaseClient, tenantId: string, poLineIds: string[]) {
  if (!poLineIds.length) return new Map<string, { rate: number; ordered: number; received: number; billed: number; stock: boolean; description: string; uom: string | null; po_id: string }>();
  const [{ data: lines }, { data: billed }] = await Promise.all([
    admin.from("purchase_order_lines").select("id, po_id, description, uom, qty_ordered, qty_received, rate, inventory_item_id").eq("tenant_id", tenantId).in("id", poLineIds),
    admin.from("purchase_order_line_bills").select("purchase_order_line_id, qty_billed").eq("tenant_id", tenantId).in("purchase_order_line_id", poLineIds),
  ]);
  const b = new Map(((billed ?? []) as { purchase_order_line_id: string; qty_billed: number }[]).map((r) => [r.purchase_order_line_id, Number(r.qty_billed)]));
  return new Map(((lines ?? []) as { id: string; po_id: string; description: string; uom: string | null; qty_ordered: number; qty_received: number; rate: number; inventory_item_id: string | null }[])
    .map((l) => [l.id, { rate: Number(l.rate), ordered: Number(l.qty_ordered), received: Number(l.qty_received), billed: b.get(l.id) ?? 0, stock: !!l.inventory_item_id, description: l.description, uom: l.uom, po_id: l.po_id }]));
}

/** Lines of a new bill from its purchase order: what is received and not yet billed (services: ordered and not billed). */
export async function linesFromOrder(admin: SupabaseClient, tenantId: string, poId: string, vatRate: number) {
  const { data: lines } = await admin.from("purchase_order_lines").select("id").eq("tenant_id", tenantId).eq("po_id", poId).order("sl_no");
  const ids = ((lines ?? []) as { id: string }[]).map((l) => l.id);
  const facts = await orderLineFacts(admin, tenantId, ids);
  const out: Partial<BillLineRow>[] = [];
  for (const id of ids) {
    const f = facts.get(id);
    if (!f) continue;
    const base = f.stock || f.received > 0 ? f.received : f.ordered;
    const qty = roundTo(base - f.billed, 4);
    if (qty <= 0) continue;
    out.push({ purchase_order_line_id: id, description: f.description, qty, uom: f.uom, rate: f.rate, amount: roundTo(qty * f.rate, 3), vat_category: "S", vat_rate: vatRate });
  }
  return out;
}

/** Checks and normalises a bill (header + lines) from a request body. Every foreign id is looked up for this tenant. */
export async function readBill(admin: SupabaseClient, tenantId: string, books: FinBooks, body: Record<string, unknown>, existing?: BillRow) {
  const d = decimalsOf(books.base_currency);
  const fin = await invoiceFinance(admin, tenantId);
  const supplierId = existing?.supplier_id ?? body.supplier_id;
  if (!isUuid(supplierId)) return fail("Choose the supplier");
  const { data: sup } = await admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).eq("id", supplierId).maybeSingle();
  if (!sup) return fail("Supplier not found", 404);

  let poId: string | null = existing?.purchase_order_id ?? null;
  if (!existing && body.purchase_order_id != null && body.purchase_order_id !== "") {
    if (!isUuid(body.purchase_order_id)) return fail("Purchase order not found", 404);
    const { data: po } = await admin.from("purchase_orders").select("id, supplier_id, source, status").eq("tenant_id", tenantId).eq("id", body.purchase_order_id).maybeSingle();
    if (!po) return fail("Purchase order not found", 404);
    if ((po as { source?: string | null }).source === "d365") return fail("The ERP keeps this purchase order; bill it there", 409);
    if (po.supplier_id !== sup.id) return fail("The purchase order is for another supplier");
    poId = po.id;
  }
  const kind = existing?.kind ?? (body.kind === "credit" ? "credit" : "bill");
  let originalId: string | null = existing?.original_bill_id ?? null;
  if (!existing && kind === "credit" && body.original_bill_id) {
    if (!isUuid(body.original_bill_id)) return fail("Bill not found", 404);
    const { data: ob } = await admin.from("supplier_bills").select("id, supplier_id, status, kind").eq("tenant_id", tenantId).eq("id", body.original_bill_id).maybeSingle();
    if (!ob || ob.supplier_id !== sup.id || ob.kind !== "bill") return fail("Bill not found", 404);
    originalId = ob.id;
  }

  const billDate = isDate(body.bill_date) ? body.bill_date : existing?.bill_date ?? new Date().toISOString().slice(0, 10);
  const dueDate = body.due_date === null || body.due_date === "" ? null : isDate(body.due_date) ? body.due_date : existing?.due_date ?? null;
  const treatment = (TREATMENTS as readonly string[]).includes(String(body.vat_treatment)) ? (body.vat_treatment as BillIn["vat_treatment"]) : existing?.vat_treatment ?? "domestic";
  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  if (rawLines.length === 0) return fail("Add at least one line");
  if (rawLines.length > 300) return fail("Too many lines on one bill");

  const ids = (k: string) => [...new Set(rawLines.map((l) => (l as Record<string, unknown>)?.[k]).filter((v): v is string => isUuid(v)))];
  const [accs, ccs, prjs, facts] = await Promise.all([
    ids("expense_account_id").length ? admin.from("fin_accounts").select("id, is_heading, active, control").eq("tenant_id", tenantId).in("id", ids("expense_account_id")) : Promise.resolve({ data: [] }),
    ids("cost_centre_id").length ? admin.from("fin_cost_centres").select("id").eq("tenant_id", tenantId).in("id", ids("cost_centre_id")) : Promise.resolve({ data: [] }),
    ids("project_id").length ? admin.from("contract_projects").select("id").eq("tenant_id", tenantId).in("id", ids("project_id")) : Promise.resolve({ data: [] }),
    orderLineFacts(admin, tenantId, ids("purchase_order_line_id")),
  ]);
  const okAcc = new Map(((accs.data ?? []) as { id: string; is_heading: boolean; active: boolean; control: string | null }[]).map((a) => [a.id, a]));
  const okCc = new Set(((ccs.data ?? []) as { id: string }[]).map((x) => x.id));
  const okPrj = new Set(((prjs.data ?? []) as { id: string }[]).map((x) => x.id));
  const tol: MatchTolerance = books.settings.match;

  const lines: (Omit<BillLineRow, "id" | "received_cost" | "product_id"> & { product_id: string | null })[] = [];
  for (const [i, raw] of rawLines.entries()) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const description = str(l.description, 500);
    if (!description) return fail(`Line ${i + 1}: add a description`);
    const qty = roundTo(Number(l.qty ?? 1), 4);
    const rate = roundTo(Number(l.rate ?? 0), 6);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) return fail(`Line ${i + 1}: quantity and rate must be numbers`);
    const exp = isUuid(l.expense_account_id) ? okAcc.get(l.expense_account_id) : undefined;
    if (l.expense_account_id && (!exp || exp.is_heading || !exp.active || exp.control)) return fail(`Line ${i + 1}: choose an active expense account`);
    const poLine = isUuid(l.purchase_order_line_id) ? l.purchase_order_line_id : null;
    const f = poLine ? facts.get(poLine) : undefined;
    if (poLine && (!f || f.po_id !== poId)) return fail(`Line ${i + 1}: the order line is not on this purchase order`);
    if (!poLine && !exp) return fail(`Line ${i + 1}: a line without an order line needs an expense account`);
    if (l.cost_centre_id && !(isUuid(l.cost_centre_id) && okCc.has(l.cost_centre_id))) return fail(`Line ${i + 1}: cost centre not found`, 404);
    if (l.project_id && !(isUuid(l.project_id) && okPrj.has(l.project_id))) return fail(`Line ${i + 1}: project not found`, 404);
    const cat = (CATS as readonly string[]).includes(String(l.vat_category)) ? String(l.vat_category) : "S";
    const vatRate = cat === "S" ? (Number.isFinite(Number(l.vat_rate)) && l.vat_rate !== null && l.vat_rate !== "" ? Number(l.vat_rate) : fin.vatRate) : 0;
    const before = f ? (existing?.status === "posted" ? f.billed - qty : f.billed) : 0;
    const match = matchLine({ poLineId: poLine, qty, rate, poRate: f?.rate, received: f?.received, billedBefore: kind === "credit" ? 0 : before, stockItem: f?.stock }, tol);
    lines.push({
      line_no: i + 1, purchase_order_line_id: poLine, product_id: null, description, qty, uom: str(l.uom, 20), rate, amount: roundTo(qty * rate, d),
      vat_category: cat, vat_rate: vatRate, expense_account_id: exp ? exp.id : null, cost_centre_id: (l.cost_centre_id as string) || null,
      project_id: (l.project_id as string) || null, match: kind === "credit" ? "none" : match,
    });
  }
  const totals = billTotals(lines, treatment, fin.vat, d);
  const header: Record<string, unknown> & { entity_id: string | null; supplier_ref: string | null } = {
    kind, supplier_id: sup.id, supplier_ref: str(body.supplier_ref, 80) ?? (existing ? existing.supplier_ref : null), bill_date: billDate, due_date: dueDate,
    purchase_order_id: poId, original_bill_id: originalId, vat_treatment: treatment, currency: books.base_currency,
    match_status: billMatch(lines.map((l) => l.match)), net: totals.net, vat: totals.vat, total: totals.total,
    note: str(body.note, 1000) ?? (existing ? existing.note : null),
    entity_id: existing?.entity_id ?? null,
  };
  if (typeof body.entity_id === "string" && body.entity_id) {
    const ents = await tenantEntities(admin, tenantId);
    if (!ents.some((e) => e.id === body.entity_id)) return fail("Entity not found", 404);
    header.entity_id = body.entity_id;
  } else if (body.entity_id === null || body.entity_id === "") header.entity_id = null;
  return { ok: true as const, header, lines, supplierName: sup.name as string };
}

/** Posts a draft bill: rebuilds the match with today's receipts and bills, builds the entry from the rules, calls fin_post_bill. */
export async function postBill(admin: SupabaseClient, tenantId: string, books: FinBooks, id: string, userId: string, email: string | null, override: { controller: boolean; note: string | null }) {
  const { data: b } = await admin.from("supplier_bills").select(BILL_COLS).eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!b) return fail("Not found", 404);
  const bill = b as unknown as BillRow;
  if (bill.status !== "draft") return fail(`The bill is ${bill.status}`, 409);
  const { data: ls } = await admin.from("supplier_bill_lines").select(LINE_COLS).eq("tenant_id", tenantId).eq("bill_id", id).order("line_no");
  const lines = (ls ?? []) as unknown as BillLineRow[];
  const d = decimalsOf(books.base_currency);
  const facts = await orderLineFacts(admin, tenantId, lines.map((l) => l.purchase_order_line_id).filter((x): x is string => !!x));
  const matches = lines.map((l) => {
    const f = l.purchase_order_line_id ? facts.get(l.purchase_order_line_id) : undefined;
    return bill.kind === "credit" ? "none" as const : matchLine({ poLineId: l.purchase_order_line_id, qty: Number(l.qty), rate: Number(l.rate), poRate: f?.rate, received: f?.received, billedBefore: f?.billed, stockItem: f?.stock }, books.settings.match);
  });
  const status = billMatch(matches);
  if (status === "mismatch" && (!override.controller || !override.note)) {
    await admin.from("supplier_bills").update({ match_status: status, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
    return fail(override.controller ? "Give a reason to post a bill that does not match" : "The bill does not match the order; a finance controller can post it with a reason", 409);
  }
  await Promise.all(lines.map((l, i) => l.match === matches[i] ? null : admin.from("supplier_bill_lines").update({ match: matches[i] }).eq("tenant_id", tenantId).eq("id", l.id)));
  await admin.from("supplier_bills").update({ match_status: status }).eq("tenant_id", tenantId).eq("id", id);

  const fin = await invoiceFinance(admin, tenantId);
  const set = await loadRuleset(admin, tenantId);
  // Receipts waiting in the queue post first, so the value they put on GRNI is there to clear.
  const poLines = [...new Set(lines.map((l) => l.purchase_order_line_id).filter((x): x is string => !!x))];
  if (poLines.length && bill.kind === "bill") await drainQuietly(admin, tenantId);
  const [onGrni, offGrni] = poLines.length && bill.kind === "bill"
    ? await Promise.all([receivedOnGrni(admin, tenantId, poLines), clearedFromGrni(admin, tenantId, poLines)])
    : [new Map(), new Map()];
  const rcs = receivedCosts(lines, bill.kind, onGrni, offGrni, d);
  const built = buildBill(bill, lines.map((l, i) => ({ ...l, amount: Number(l.amount), vat_rate: Number(l.vat_rate), received_cost: rcs[i] })), set, { vatOn: fin.vat, currency: books.base_currency, decimals: d, dueDays: books.settings.default_terms_days });
  if ("error" in built) return fail(built.error);
  const { data: entryId, error } = await admin.rpc("fin_post_bill", {
    p_tenant: tenantId, p_bill_id: id,
    p_entry: { lines: built.lines, items: built.items, tax: built.tax, event: built.event, entry_date: bill.bill_date, description: `${bill.kind === "credit" ? "Supplier credit" : "Supplier bill"} ${bill.ref}${bill.supplier_ref ? ` (${bill.supplier_ref})` : ""}` },
    p_snapshot: lines.map((l, i) => ({ line_id: l.id, received_cost: rcs[i] })).filter((x) => x.received_cost !== null), p_user: userId, p_override: status === "mismatch", p_note: override.note,
  });
  if (error) { const fn = parseFnError(error); if (!fn) console.error("[finance] bill", error.message); return fail(fn?.message ?? "Could not post the bill", fn?.status ?? 500); }
  await logChange(admin, {
    tenantId, objectType: "supplier_bills", objectId: id, objectLabel: bill.ref, action: "update", actorId: userId, actorEmail: email,
    changes: [{ field: "status", from: "draft", to: "posted" }, ...(status === "mismatch" ? [{ field: "match override", from: null, to: override.note }] : [])],
  });
  return { ok: true as const, entryId: entryId as string };
}

/** Replaces a draft's lines (service role; the bill was checked to be this tenant's draft by the caller). */
export async function replaceBillLines(admin: SupabaseClient, tenantId: string, billId: string, lines: Record<string, unknown>[]) {
  const { error: del } = await admin.from("supplier_bill_lines").delete().eq("tenant_id", tenantId).eq("bill_id", billId);
  if (del) return del;
  if (!lines.length) return null;
  const { error } = await admin.from("supplier_bill_lines").insert(lines.map((l) => ({ ...l, tenant_id: tenantId, bill_id: billId })));
  return error ?? null;
}

/** One bill with its lines, supplier, order, entry and open amount (record page and GET route). */
export async function loadBill(admin: SupabaseClient, tenantId: string, id: string) {
  const { data: b, error } = await admin.from("supplier_bills").select(BILL_COLS).eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (error || !b) return { bill: null, error };
  const bill = b as unknown as BillRow;
  const [{ data: lines }, { data: sup }, { data: po }, { data: entry }, { data: item }, { data: orig }] = await Promise.all([
    admin.from("supplier_bill_lines").select(LINE_COLS).eq("tenant_id", tenantId).eq("bill_id", id).order("line_no"),
    admin.from("suppliers").select("id, name, email").eq("tenant_id", tenantId).eq("id", bill.supplier_id).maybeSingle(),
    bill.purchase_order_id ? admin.from("purchase_orders").select("id, ref, status").eq("tenant_id", tenantId).eq("id", bill.purchase_order_id).maybeSingle() : Promise.resolve({ data: null }),
    bill.entry_id ? admin.from("fin_entries").select("id, ref, reversed_by_id").eq("tenant_id", tenantId).eq("id", bill.entry_id).maybeSingle() : Promise.resolve({ data: null }),
    bill.entry_id ? admin.from("fin_open_items").select("id, open_amount, due_date, status").eq("tenant_id", tenantId).eq("entry_id", bill.entry_id).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    bill.original_bill_id ? admin.from("supplier_bills").select("id, ref").eq("tenant_id", tenantId).eq("id", bill.original_bill_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    bill, lines: (lines ?? []) as unknown as BillLineRow[], supplier: sup as { id: string; name: string; email: string | null } | null,
    order: po as { id: string; ref: string; status: string } | null, entry: entry as { id: string; ref: string; reversed_by_id: string | null } | null,
    openItem: item as { id: string; open_amount: number; due_date: string; status: string } | null, original: orig as { id: string; ref: string } | null, error: null,
  };
}

/** The bill's document type (rule 11): the one chosen, else the workspace default for bills or credits. Its prefix numbers the
 *  bill and `po_required` refuses a bill without an order. Only this workspace's active types are accepted. */
export async function billType(admin: SupabaseClient, tenantId: string, kind: "bill" | "credit", typeId: unknown) {
  let q = admin.from("fin_document_types").select("id, prefix, settings").eq("tenant_id", tenantId).eq("object", "bill").eq("kind", kind).eq("active", true);
  q = isUuid(typeId) ? q.eq("id", typeId) : q.order("is_default", { ascending: false }).order("sort_order");
  const { data } = await q.limit(1);
  const t = ((data ?? []) as { id: string; prefix: string; settings: { po_required?: boolean } | null }[])[0];
  if (!t && isUuid(typeId)) return null;
  return { id: t?.id ?? null, prefix: t?.prefix ?? (kind === "credit" ? "SCN" : "BILL"), poRequired: t?.settings?.po_required === true };
}
