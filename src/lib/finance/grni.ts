import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { roundTo } from "./money";

// Goods received not invoiced (design 9.4, F5). A goods receipt's stock document puts its value on GRNI (stock.RCV_PO); a bill
// line for the same order line takes it off again (received_cost). Both sides are read here, for this tenant only: the value a
// receipt put on GRNI counts only once its stock document has a ledger entry, so a receipt dated before go-live (or not posted
// yet) leaves the bill on expense instead of clearing something that was never there.

export type Position = { qty: number; value: number };
const add = (m: Map<string, Position>, k: string, qty: number, value: number) => {
  const p = m.get(k) ?? { qty: 0, value: 0 };
  m.set(k, { qty: p.qty + qty, value: p.value + value });
};
const CHUNK = 200;

async function chunks<T>(ids: string[], run: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await run(ids.slice(i, i + CHUNK))));
  return out;
}

/** Per purchase order line: quantity and value that posted receipts put on GRNI. Empty without the Logistics tables. */
export async function receivedOnGrni(admin: SupabaseClient, tenantId: string, poLineIds: string[] | null): Promise<Map<string, Position>> {
  const out = new Map<string, Position>();
  let rq = admin.from("goods_receipt_lines").select("id, purchase_order_line_id").eq("tenant_id", tenantId).not("purchase_order_line_id", "is", null);
  if (poLineIds) {
    if (!poLineIds.length) return out;
    rq = rq.in("purchase_order_line_id", poLineIds);
  }
  const { data: rl, error } = await rq.limit(20000);
  if (error || !rl?.length) return out;
  const poOf = new Map((rl as { id: string; purchase_order_line_id: string }[]).map((r) => [r.id, r.purchase_order_line_id]));
  const moves = await chunks([...poOf.keys()], async (part) => {
    const { data } = await admin.from("stock_movements").select("document_id, qty, value, is_reversal, source_line_id")
      .eq("tenant_id", tenantId).eq("movement_type", "RCV_PO").eq("source_line_type", "receipt_line").in("source_line_id", part);
    return (data ?? []) as { document_id: string; qty: number; value: number; is_reversal: boolean; source_line_id: string }[];
  });
  if (!moves.length) return out;
  const posted = new Set(await chunks([...new Set(moves.map((m) => m.document_id))], async (part) => {
    const { data } = await admin.from("fin_entries").select("source_id").eq("tenant_id", tenantId).eq("source_type", "stock_document").in("source_id", part);
    return ((data ?? []) as { source_id: string }[]).map((e) => e.source_id);
  }));
  for (const m of moves) {
    if (!posted.has(m.document_id)) continue;
    const po = poOf.get(m.source_line_id);
    if (po) add(out, po, (m.is_reversal ? -1 : 1) * Number(m.qty), Number(m.value));
  }
  return out;
}

/** Per purchase order line: quantity and received cost that posted bills took off GRNI (credits count against it). */
export async function clearedFromGrni(admin: SupabaseClient, tenantId: string, poLineIds: string[] | null): Promise<Map<string, Position>> {
  const out = new Map<string, Position>();
  let q = admin.from("supplier_bill_lines").select("bill_id, purchase_order_line_id, qty, received_cost").eq("tenant_id", tenantId).not("received_cost", "is", null);
  if (poLineIds) {
    if (!poLineIds.length) return out;
    q = q.in("purchase_order_line_id", poLineIds);
  }
  const { data: ls, error } = await q.limit(20000);
  if (error || !ls?.length) return out;
  const lines = ls as { bill_id: string; purchase_order_line_id: string | null; qty: number; received_cost: number }[];
  const bills = await chunks([...new Set(lines.map((l) => l.bill_id))], async (part) => {
    const { data } = await admin.from("supplier_bills").select("id, kind").eq("tenant_id", tenantId).eq("status", "posted").in("id", part);
    return (data ?? []) as { id: string; kind: string }[];
  });
  const kind = new Map(bills.map((b) => [b.id, b.kind]));
  for (const l of lines) {
    const k = kind.get(l.bill_id);
    if (!k || !l.purchase_order_line_id) continue;
    const s = k === "credit" ? -1 : 1;
    add(out, l.purchase_order_line_id, s * Number(l.qty), s * Number(l.received_cost));
  }
  return out;
}

export type GrniRow = { purchase_order_line_id: string; po_id: string; po_ref: string; supplier_name: string; description: string; received: number; billed: number; open: number };

/** The GRNI check (design 9, F5): per order line, what receipts put on GRNI less what bills took off. The total is what the
 *  GRNI account should hold; a difference points at the document. */
export async function grniReport(admin: SupabaseClient, tenantId: string, decimals: number): Promise<{ rows: GrniRow[]; total: number; ledger: number }> {
  const [rec, clr] = await Promise.all([receivedOnGrni(admin, tenantId, null), clearedFromGrni(admin, tenantId, null)]);
  const ids = [...new Set([...rec.keys(), ...clr.keys()])];
  const lines = await chunks(ids, async (part) => {
    const { data } = await admin.from("purchase_order_lines").select("id, po_id, description").eq("tenant_id", tenantId).in("id", part);
    return (data ?? []) as { id: string; po_id: string; description: string }[];
  });
  const pos = await chunks([...new Set(lines.map((l) => l.po_id))], async (part) => {
    const { data } = await admin.from("purchase_orders").select("id, ref, supplier_id").eq("tenant_id", tenantId).in("id", part);
    return (data ?? []) as { id: string; ref: string; supplier_id: string | null }[];
  });
  const sups = await chunks([...new Set(pos.map((p) => p.supplier_id).filter((x): x is string => !!x))], async (part) => {
    const { data } = await admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", part);
    return (data ?? []) as { id: string; name: string }[];
  });
  const po = new Map(pos.map((p) => [p.id, p]));
  const sup = new Map(sups.map((s) => [s.id, s.name]));
  const rows: GrniRow[] = lines.map((l) => {
    const received = roundTo(rec.get(l.id)?.value ?? 0, decimals);
    const billed = roundTo(clr.get(l.id)?.value ?? 0, decimals);
    const p = po.get(l.po_id);
    return { purchase_order_line_id: l.id, po_id: l.po_id, po_ref: p?.ref ?? "", supplier_name: (p?.supplier_id && sup.get(p.supplier_id)) || "", description: l.description, received, billed, open: roundTo(received - billed, decimals) };
  }).filter((r) => r.open !== 0).sort((a, b) => a.po_ref.localeCompare(b.po_ref));
  const { data: role } = await admin.from("fin_account_roles").select("account_id").eq("tenant_id", tenantId).eq("role", "grni").maybeSingle();
  let ledger = 0;
  const acc = (role as { account_id: string } | null)?.account_id;
  if (acc) {
    const { data: bal } = await admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: "1900-01-01", p_to: "9999-12-31", p_cost_centre: null, p_project: null, p_entity: null });
    const row = ((bal ?? []) as { account_id: string; closing: number }[]).find((r) => r.account_id === acc);
    if (row) ledger = roundTo(-Number(row.closing), decimals);
  }
  return { rows, total: roundTo(rows.reduce((s, r) => s + r.open, 0), decimals), ledger };
}
