import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import { BIN_KINDS, type BinKind } from "@/lib/logistics/types";
import type { RowOutcome } from "@/lib/import/types";
import { adminOnly, dwCaller, writer } from "@/lib/logistics/dw";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { tenantId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouse_bins");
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
    if ("zone" in values) patch.zone = values.zone || null;
    if (BIN_KINDS.includes(values.kind as BinKind)) patch.kind = values.kind;
    if (values.pick_sequence && Number.isInteger(Number(values.pick_sequence))) patch.pick_sequence = Number(values.pick_sequence);
    if (values.is_blocked === "true" || values.is_blocked === "false") patch.is_blocked = values.is_blocked === "true";
    if (Object.keys(patch).length === 0) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    prepared.push({ rowNum, id, patch });
  }
  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  const { admin, actorId, actorEmail } = await writer();
  return NextResponse.json(await updateRows(admin, "warehouse_bins", tenantId, prepared, outcomes, { objectType: "warehouses", labelField: "code", actorId, actorEmail }));
}
