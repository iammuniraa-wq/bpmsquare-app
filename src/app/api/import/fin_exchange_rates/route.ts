import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChangeBatch, type ChangeLogEntryParams } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { readImportBody, summarise } from "@/lib/import/server";
import { FIN_EXCHANGE_RATES_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { cleanRate } from "@/lib/finance/fx";

// A rate for a currency and date already held is replaced, so a corrected file is simply imported again (no Update mode).
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_exchange_rates", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_exchange_rates");
  if (gate) return gate;
  const { admin, userId, email } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const outcomes: RowOutcome[] = [];
  const logs: ChangeLogEntryParams[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(FIN_EXCHANGE_RATES_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const parsed = cleanRate(validated.values, ctx.books!.base_currency);
    if (!parsed.ok) { outcomes.push({ rowNum, status: "failed", reason: parsed.error }); continue; }
    const { data, error } = await admin.from("fin_exchange_rates")
      .upsert({ ...parsed.value, tenant_id: tenantId, created_by: userId }, { onConflict: "tenant_id,currency,rate_date" }).select("id").single();
    if (error || !data) { outcomes.push({ rowNum, status: "failed", reason: error?.message ?? "Could not save" }); continue; }
    const id = (data as { id: string }).id;
    outcomes.push({ rowNum, status: "inserted" });
    logs.push({ tenantId, objectType: "fin_exchange_rates", objectId: id, objectLabel: `${parsed.value.currency} ${parsed.value.rate_date}`, action: "create", actorId: userId, actorEmail: email, changes: [{ field: "rate", from: null, to: parsed.value.rate }] });
  }
  await logChangeBatch(admin, logs);
  return NextResponse.json(summarise(outcomes));
}
