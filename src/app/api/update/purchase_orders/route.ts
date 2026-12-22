import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import type { RowOutcome } from "@/lib/import/types";
import { cleanPoCommercial, PO_COMMERCIAL_KEYS } from "@/lib/purchaseOrders/commercial";

// Mirrors src/app/api/purchase-orders/[id]/route.ts PATCH's field-editable subset.
const ALLOWED = ["order_date", "expected_date", "notes", "terms", "custom_data"];
// Buyer and company are workspace pointers, set on the record and never from a file.
const FILE_COMMERCIAL = PO_COMMERCIAL_KEYS.filter((k) => k !== "buyer_id" && k !== "entity_id");

// The column is absent while 0290 is pending, and then no order is from the ERP.
async function erpOrderIds(supabase: Awaited<ReturnType<typeof requireTenantUser>>["supabase"], tenantId: string, ids: string[]) {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from("purchase_orders").select("id").eq("tenant_id", tenantId).eq("source", "d365").in("id", ids.slice(i, i + 200));
    for (const r of data ?? []) found.add(r.id as string);
  }
  return found;
}

export async function POST(request: NextRequest) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  // A tenant without the module cannot read or write its data in bulk
  // either -- the gate is the same question the nav and the v1 API ask.
  const gate = await assertObjectFeature(tenantId, "purchase_orders");
  if (gate) return gate;

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });

  const prepared: PreparedUpdate[] = [];
  const outcomes: RowOutcome[] = [];

  for (const { rowNum, values } of rows) {
    const id = values.id?.trim();
    if (!id) {
      outcomes.push({ rowNum, status: "failed", reason: "Record ID is required to update a row" });
      continue;
    }

    const patch: Record<string, unknown> = {};
    for (const key of ALLOWED) if (key in values) patch[key] = values[key] || null;

    const commercial = cleanPoCommercial(Object.fromEntries(Object.entries(values).filter(([k]) => FILE_COMMERCIAL.includes(k))));
    if (!commercial.ok) {
      outcomes.push({ rowNum, status: "failed", reason: commercial.error });
      continue;
    }
    Object.assign(patch, commercial.patch);

    if (Object.keys(patch).length === 0) {
      outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" });
      continue;
    }

    prepared.push({ rowNum, id, patch });
  }

  const fromErp = await erpOrderIds(supabase, tenantId, prepared.map((p) => p.id));
  const editable = prepared.filter((p) => {
    if (!fromErp.has(p.id)) return true;
    outcomes.push({ rowNum: p.rowNum, status: "failed", reason: "This order comes from Dynamics 365 and is changed there" });
    return false;
  });

  if (editable.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  const user = await getAuthUser();
  return NextResponse.json(await updateRows(supabase, "purchase_orders", tenantId, editable, outcomes, {
    objectType: "purchase_orders", labelField: "ref", actorId: user?.id, actorEmail: user?.email,
  }));
}
