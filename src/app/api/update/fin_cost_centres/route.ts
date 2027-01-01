import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";

// The code is kept: postings report by it.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_cost_centres", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_cost_centres");
  if (gate) return gate;
  const { admin, userId, email } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const prepared: PreparedUpdate[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const id = values.id?.trim();
    if (!id) { outcomes.push({ rowNum, status: "failed", reason: "Record ID is required to update a row" }); continue; }
    const patch: Record<string, unknown> = {};
    if (values.name?.trim()) patch.name = values.name.trim().slice(0, 120);
    if (values.active === "true" || values.active === "false") patch.active = values.active === "true";
    if (Object.keys(patch).length === 0) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    prepared.push({ rowNum, id, patch });
  }
  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  return NextResponse.json(await updateRows(admin, "fin_cost_centres", tenantId, prepared, outcomes, { objectType: "fin_cost_centres", labelField: "code", actorId: userId, actorEmail: email }));
}
