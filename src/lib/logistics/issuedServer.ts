import "server-only";
import { NextResponse } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, guard, isUuid, ownsRow } from "./server";

const SOURCES = { work_order: ["work_orders", "work_order_id"], project: ["contract_projects", "contract_project_id"] } as const;

/** Stock issued to one work order or project, from posted adjustments. The cost is for stock controllers only. */
export async function issuedResponse(source: keyof typeof SOURCES, id: string) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, controller } = ctx;
  const [table, column] = SOURCES[source];
  if (!isUuid(id) || !(await ownsRow(admin, tenantId, table, id))) return bad("Not found", 404);
  const { data, error } = await admin.from("stock_journals").select("id, ref, posting_date, stock_document_id").eq("tenant_id", tenantId).eq(column, id).eq("status", "posted").order("posting_date");
  if (error) return isSchemaPending(error) ? NextResponse.json({ rows: [], needsDatabaseUpdate: true }) : dbFailure(error);
  const journals = (data ?? []) as { id: string; ref: string; posting_date: string; stock_document_id: string | null }[];
  const docs = journals.map((j) => j.stock_document_id).filter(Boolean) as string[];
  const { data: moves } = docs.length
    ? await admin.from("stock_movements").select("id, document_id, product_id, qty, value, direction").eq("tenant_id", tenantId).in("document_id", docs)
    : { data: [] };
  const list = (moves ?? []) as { id: string; document_id: string; product_id: string; qty: number; value: number; direction: number }[];
  const ids = [...new Set(list.map((m) => m.product_id))];
  const { data: products } = ids.length ? await admin.from("products").select("id, name, uom").eq("tenant_id", tenantId).in("id", ids) : { data: [] };
  const byId = new Map(((products ?? []) as { id: string; name: string; uom: string | null }[]).map((p) => [p.id, p]));
  const byDoc = new Map(journals.map((j) => [j.stock_document_id, j]));
  return NextResponse.json({
    rows: list.map((m) => ({
      id: m.id, journal_id: byDoc.get(m.document_id)?.id, ref: byDoc.get(m.document_id)?.ref, date: byDoc.get(m.document_id)?.posting_date,
      name: byId.get(m.product_id)?.name ?? "", uom: byId.get(m.product_id)?.uom ?? "", qty: Number(m.qty),
      ...(controller ? { cost: Math.abs(Number(m.value)) } : {}),
    })),
  });
}
