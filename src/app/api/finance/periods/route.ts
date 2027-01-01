import { NextResponse } from "next/server";
import { dbFailure, emptyPending, financeGuard } from "@/lib/finance/server";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await financeGuard("ledger", "fin_periods");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const [years, periods] = await Promise.all([
    admin.from("fin_fiscal_years").select("id, name, start_date, end_date").eq("tenant_id", tenantId).order("start_date"),
    admin.from("fin_periods").select("id, year_id, period_no, name, start_date, end_date, status, closed_at").eq("tenant_id", tenantId).order("start_date"),
  ]);
  if (years.error) return isSchemaPending(years.error) ? emptyPending() : dbFailure(years.error);
  return NextResponse.json({ years: years.data ?? [], rows: periods.data ?? [] });
}
