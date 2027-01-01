import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { collectCustomData, insertRows, readImportBody, summarise, type PreparedRow } from "@/lib/import/server";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { cleanAccount } from "@/lib/finance/accountInput";

const TYPE_OF: Record<string, string> = {
  current_asset: "asset", fixed_asset: "asset", current_liability: "liability", long_term_liability: "liability", equity: "equity",
  revenue: "income", other_income: "income", cost_of_sales: "expense", operating_expense: "expense", other_expense: "expense",
};

export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_accounts", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_accounts");
  if (gate) return gate;
  const { supabase, admin, userId, email } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const [fieldConfig, salesConfig] = await Promise.all([getEffectiveFieldConfig(supabase, tenantId, "fin_account"), getSalesConfig(supabase, tenantId)]);
  const spec = buildObjectSpec("fin_accounts", fieldConfig, salesConfig);

  const prepared: PreparedRow[] = [];
  const outcomes: RowOutcome[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(spec, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const parsed = await cleanAccount(admin, tenantId, {
      code: v.code, name: v.name, name_ar: v.name_ar || null, subtype: v.subtype, type: TYPE_OF[v.subtype], control: v.control || null,
      active: v.active !== "false", is_heading: false, parent_id: null, custom_data: collectCustomData(values) ?? undefined,
    }, null);
    if (!parsed.ok) { outcomes.push({ rowNum, status: "failed", reason: parsed.error }); continue; }
    prepared.push({ rowNum, record: { ...parsed.value, tenant_id: tenantId } });
  }
  if (prepared.length === 0) return NextResponse.json(summarise(outcomes));
  return NextResponse.json(await insertRows(admin, "fin_accounts", prepared, outcomes, { objectType: "fin_accounts", labelField: "code", actorId: userId, actorEmail: email }));
}
