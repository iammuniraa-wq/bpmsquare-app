import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import type { RowOutcome } from "@/lib/import/types";
import { adminOnly, dwCaller, writer } from "@/lib/logistics/dw";

// Code and the bin switches are left to the warehouse screen: they are guarded there by what the warehouse holds.
const ALLOWED = ["name", "status", "address", "city", "country", "custom_data"];

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { tenantId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouses");
  if (gate) return gate;
  if (role !== "admin") return adminOnly();

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const prepared: PreparedUpdate[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const id = values.id?.trim();
    if (!id) { outcomes.push({ rowNum, status: "failed", reason: "Record ID is required to update a row" }); continue; }
    const patch: Record<string, unknown> = {};
    for (const key of ALLOWED) if (key in values) patch[key] = values[key] || null;
    if (patch.name === null) delete patch.name;
    if (patch.status && patch.status !== "active" && patch.status !== "inactive") { outcomes.push({ rowNum, status: "failed", reason: "Status is active or inactive" }); continue; }
    if (patch.status === null) delete patch.status;
    if (Object.keys(patch).length === 0) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    prepared.push({ rowNum, id, patch });
  }
  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  const { admin, actorId, actorEmail } = await writer();
  return NextResponse.json(await updateRows(admin, "warehouses", tenantId, prepared, outcomes, { objectType: "warehouses", labelField: "code", actorId, actorEmail }));
}
