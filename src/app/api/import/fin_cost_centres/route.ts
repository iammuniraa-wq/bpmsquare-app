import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { insertRows, readImportBody, summarise, type PreparedRow } from "@/lib/import/server";
import { FIN_COST_CENTRES_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { cleanCostCentre } from "@/lib/finance/costCentres";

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
  const prepared: PreparedRow[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(FIN_COST_CENTRES_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const parsed = cleanCostCentre({ code: v.code, name: v.name, active: v.active !== "false" });
    if (!parsed.ok) { outcomes.push({ rowNum, status: "failed", reason: parsed.error }); continue; }
    prepared.push({ rowNum, record: { ...parsed.value, tenant_id: tenantId } });
  }
  if (prepared.length === 0) return NextResponse.json(summarise(outcomes));
  return NextResponse.json(await insertRows(admin, "fin_cost_centres", prepared, outcomes, { objectType: "fin_cost_centres", labelField: "code", actorId: userId, actorEmail: email }));
}
