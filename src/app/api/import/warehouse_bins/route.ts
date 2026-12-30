import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { fetchAllRows, insertRows, nameKey, readImportBody, summarise, type PreparedRow } from "@/lib/import/server";
import { WAREHOUSE_BINS_SPEC } from "@/lib/import/logisticsSchema";
import type { RowOutcome } from "@/lib/import/types";
import { adminOnly, dwCaller, writer } from "@/lib/logistics/dw";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouse_bins");
  if (gate) return gate;
  if (role !== "admin") return adminOnly();

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const warehouses = await fetchAllRows<{ id: string; code: string }>(supabase, "warehouses", "id, code", tenantId);
  const byCode = new Map(warehouses.map((w) => [nameKey(w.code), w.id]));

  const prepared: PreparedRow[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(WAREHOUSE_BINS_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const warehouseId = byCode.get(nameKey(v.warehouse_code));
    if (!warehouseId) { outcomes.push({ rowNum, status: "failed", reason: `Warehouse "${v.warehouse_code}" not found` }); continue; }
    prepared.push({
      rowNum,
      record: {
        tenant_id: tenantId, warehouse_id: warehouseId, code: v.code.trim().toUpperCase(), zone: v.zone ?? null,
        kind: v.kind || "storage", pick_sequence: v.pick_sequence ? Number(v.pick_sequence) : 0, is_blocked: v.is_blocked === "true",
      },
    });
  }
  if (prepared.length === 0) return NextResponse.json(summarise(outcomes));
  const { admin, actorId, actorEmail } = await writer();
  return NextResponse.json(await insertRows(admin, "warehouse_bins", prepared, outcomes, { objectType: "warehouses", labelField: "code", actorId, actorEmail }));
}
