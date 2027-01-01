import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { canEditWorkcenter, canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows, readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import { mergeCfValues } from "@/lib/customData";
import type { ExportFilter, ExportResponse, RowOutcome } from "@/lib/import/types";
import { writer, type dwCaller } from "./dw";

// Bulk export and update of receipt and delivery HEADERS. Only descriptive fields change from a file; quantities, status
// and stock move through posting, never here.

const DOCS = {
  goods_receipts: {
    registry: "goods_receipt", workcenter: "logistics_inbound", openStatuses: ["draft", "expected"],
    texts: { supplier_delivery_note: 100, note: 500 }, dates: ["received_date"],
  },
  deliveries: {
    registry: "delivery", workcenter: "logistics_outbound", openStatuses: ["draft", "released", "picked", "packed", "shipped"],
    texts: { vehicle_no: 100, note: 500 }, dates: ["planned_date"],
  },
} as const;

type Id = keyof typeof DOCS;

type Caller = Exclude<Awaited<ReturnType<typeof dwCaller>>, NextResponse>;

async function allowed(id: Id, edit: boolean, ctx: Caller) {
  const perms = await resolvePermissions(ctx.supabase, ctx.tenantId, ctx.userId, ctx.role as "admin" | "member");
  return (edit ? canEditWorkcenter : canViewWorkcenter)(perms, DOCS[id].workcenter) ? null : NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

export async function exportDocs(id: Id, request: NextRequest, ctx: Caller) {
  const refused = await allowed(id, false, ctx);
  if (refused) return refused;
  const { supabase, tenantId } = ctx;
  const { filters = [] } = (await request.json().catch(() => ({}))) as { filters?: ExportFilter[] };
  const [fieldConfig, salesConfig, docs] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, DOCS[id].registry),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(supabase, id, "*", tenantId),
  ]);
  const spec = buildObjectSpec(id, fieldConfig, salesConfig);
  const rows = docs.map((d) => ({ ...rowToExportValues(d, spec.fields), id: d.id as string }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(spec.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}

export async function updateDocs(id: Id, request: NextRequest, ctx: Caller) {
  const refused = await allowed(id, true, ctx);
  if (refused) return refused;
  const { tenantId } = ctx;
  const doc = DOCS[id];
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const { admin, actorId, actorEmail } = await writer();
  const ids = [...new Set(rows.map((r) => r.values.id?.trim()).filter((x): x is string => !!x))];
  const { data } = ids.length ? await admin.from(id).select("*").in("id", ids).eq("tenant_id", tenantId) : { data: [] };
  const byId = new Map(((data ?? []) as { id: string; ref: string; status: string; custom_data?: Record<string, unknown> | null }[]).map((b) => [b.id, b]));

  const prepared: PreparedUpdate[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const fail = (reason: string) => outcomes.push({ rowNum, status: "failed", reason });
    const recordId = values.id?.trim();
    if (!recordId) { fail("Record ID is required to update a row"); continue; }
    const before = byId.get(recordId);
    if (!before) { fail(`No record with id "${recordId}" found in this workspace`); continue; }
    if (!(doc.openStatuses as readonly string[]).includes(before.status)) { fail(`${before.ref} is ${before.status}, so it can't be changed`); continue; }
    const patch: Record<string, unknown> = {};
    for (const [k, max] of Object.entries(doc.texts)) if (values[k]?.trim()) patch[k] = values[k].trim().slice(0, max);
    let badDate = "";
    for (const k of doc.dates) {
      const v = values[k]?.trim();
      if (!v) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))) patch[k] = v;
      else badDate = k;
    }
    if (badDate) { fail(`${badDate} must be a date (YYYY-MM-DD)`); continue; }
    const merged = mergeCfValues(before.custom_data, values);
    if (merged) patch.custom_data = merged;
    if (Object.keys(patch).length === 0) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    prepared.push({ rowNum, id: recordId, patch: { ...patch, updated_at: new Date().toISOString() }, diffPatch: patch });
  }
  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  return NextResponse.json(await updateRows(admin, id, tenantId, prepared, outcomes, { objectType: id, labelField: "ref", actorId, actorEmail }));
}
