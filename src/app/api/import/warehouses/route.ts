import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { collectCustomData, insertRows, readImportBody, summarise, type PreparedRow } from "@/lib/import/server";
import type { RowOutcome } from "@/lib/import/types";
import { adminOnly, dwCaller, writer } from "@/lib/logistics/dw";
import { cleanWarehouse } from "@/lib/logistics/warehouseInput";
import { ensureReceivingBin } from "@/lib/logistics/warehouseServer";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouses");
  if (gate) return gate;
  if (role !== "admin") return adminOnly();

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const [fieldConfig, salesConfig] = await Promise.all([getEffectiveFieldConfig(supabase, tenantId, "warehouse"), getSalesConfig(supabase, tenantId)]);
  const spec = buildObjectSpec("warehouses", fieldConfig, salesConfig);

  const prepared: PreparedRow[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(spec, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const parsed = cleanWarehouse({ ...v, bins_enabled: v.bins_enabled === "true", allow_negative: v.allow_negative === "true", custom_data: collectCustomData(values) ?? undefined }, true);
    if (!parsed.ok) { outcomes.push({ rowNum, status: "failed", reason: parsed.error }); continue; }
    prepared.push({ rowNum, record: { ...parsed.value, tenant_id: tenantId } });
  }
  if (prepared.length === 0) return NextResponse.json(summarise(outcomes));

  const { admin, actorId, actorEmail } = await writer();
  const result = await insertRows(admin, "warehouses", prepared, outcomes, { objectType: "warehouses", labelField: "code", actorId, actorEmail });
  // Bins on means a receiving bin, as when a warehouse is added on screen.
  const { data } = await admin.from("warehouses").select("id").eq("tenant_id", tenantId).eq("bins_enabled", true).is("receiving_bin_id", null);
  for (const w of (data ?? []) as { id: string }[]) await ensureReceivingBin(admin, tenantId, w.id);
  return NextResponse.json(result);
}
