import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";

// Code, group and control are left to the account screen: once an account is used they are history (fin_accounts_guard).
const ALLOWED = ["name", "name_ar", "active", "custom_data"];

export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_accounts", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_accounts");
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
    for (const key of ALLOWED) if (key in values) patch[key] = values[key] || null;
    if (patch.name === null) delete patch.name;
    if ("active" in patch) {
      if (patch.active !== "true" && patch.active !== "false") { outcomes.push({ rowNum, status: "failed", reason: "Active is true or false" }); continue; }
      patch.active = patch.active === "true";
    }
    if (Object.keys(patch).length === 0) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    prepared.push({ rowNum, id, patch });
  }
  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  return NextResponse.json(await updateRows(admin, "fin_accounts", tenantId, prepared, outcomes, { objectType: "fin_accounts", labelField: "code", actorId: userId, actorEmail: email }));
}
