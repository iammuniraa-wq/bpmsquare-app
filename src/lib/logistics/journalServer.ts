import "server-only";
import { bad, dbFailure, isUuid, ownsRow, type LgCtx } from "./server";
import { resolveLines, type ResolvedLine } from "./lines";
import { JOURNAL_KINDS, type JournalKind } from "./types";

export type JournalRow = Record<string, unknown> & { id: string; ref: string; kind: JournalKind; status: string; warehouse_id: string; posting_date: string; stock_document_id: string | null };

export async function loadJournal({ admin, tenantId }: LgCtx, id: string): Promise<JournalRow | null> {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("stock_journals").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as JournalRow | null;
}

/** Header and lines of a draft as they arrive: every id on them is checked against this workspace. */
export async function readJournalBody(ctx: LgCtx, body: Record<string, unknown>) {
  const { admin, tenantId } = ctx;
  const kind = JOURNAL_KINDS.find((k) => k === body.kind);
  if (!kind) return { res: bad("Choose what this adjustment is") };
  if (!(await ownsRow(admin, tenantId, "warehouses", body.warehouse_id))) return { res: bad("Choose a warehouse", 422) };
  const date = String(body.posting_date ?? "") || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { res: bad("Posting date is not a date") };
  const header: Record<string, unknown> = {
    kind, warehouse_id: body.warehouse_id as string, posting_date: date,
    note: String(body.note ?? "").trim().slice(0, 500) || null, work_order_id: null, contract_project_id: null,
  };
  if (kind === "work_order_issue") {
    if (!(await ownsRow(admin, tenantId, "work_orders", body.work_order_id))) return { res: bad("Choose a work order", 422) };
    header.work_order_id = body.work_order_id;
  }
  if (kind === "project_issue") {
    if (!(await ownsRow(admin, tenantId, "contract_projects", body.contract_project_id))) return { res: bad("Choose a project", 422) };
    header.contract_project_id = body.contract_project_id;
  }
  const lines = await resolveLines(admin, tenantId, body.lines, { warehouseId: body.warehouse_id as string, serials: true, receiving: kind === "opening" || kind === "other_receipt" });
  if (!lines.ok) return { res: bad(lines.error, lines.status) };
  return { header, lines: lines.lines };
}

export async function replaceJournalLines({ admin, tenantId }: LgCtx, journalId: string, lines: ResolvedLine[]) {
  const del = await admin.from("stock_journal_lines").delete().eq("tenant_id", tenantId).eq("journal_id", journalId);
  if (del.error) return dbFailure(del.error);
  const { error } = await admin.from("stock_journal_lines").insert(lines.map((l) => ({
    tenant_id: tenantId, journal_id: journalId, line_no: l.line_no, product_id: l.product_id, qty: l.qty, uom: l.uom, qty_base: l.qty_base,
    bin_id: l.bin_id, batch_id: l.batch_id, batch_no: l.batch_no, expiry_date: l.expiry_date, unit_cost: l.unit_cost, reason_id: l.reason_id, note: l.note, ...(l.serials ? { serials: l.serials } : {}),
  })));
  return error ? dbFailure(error) : null;
}
