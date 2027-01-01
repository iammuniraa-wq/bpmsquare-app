import "server-only";
import { NextResponse } from "next/server";
import { nameKey } from "@/lib/import/server";
import { bad, booksBlock, financeGuard, type FinanceArea, type FinCtx } from "./server";

/** A Data Workbench call on a Finance object: module, finance access, and for a write the books kept here and a controller.
 *  Supplier bills only make drafts, so anyone with Payables may load them (`draftsOnly`). */
export async function financeDw(object: string, write: boolean, area: FinanceArea = "ledger", draftsOnly = false): Promise<FinCtx | NextResponse> {
  const ctx = await financeGuard(area, object);
  if (ctx instanceof NextResponse) return ctx;
  if (!write) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  if (!draftsOnly && !ctx.controller) return bad("Only a finance controller can load this", 403);
  return ctx;
}

/** Code → id of this workspace's ledger accounts and cost centres, for resolving a file's codes. */
export async function codeMaps(ctx: FinCtx) {
  const [acc, cc] = await Promise.all([
    ctx.admin.from("fin_accounts").select("id, code, control, is_heading, active").eq("tenant_id", ctx.tenantId),
    ctx.admin.from("fin_cost_centres").select("id, code, active").eq("tenant_id", ctx.tenantId),
  ]);
  type A = { id: string; code: string; control: string | null; is_heading: boolean; active: boolean };
  return {
    accounts: new Map(((acc.data ?? []) as A[]).map((a) => [nameKey(a.code), a])),
    costCentres: new Map(((cc.data ?? []) as { id: string; code: string; active: boolean }[]).map((c) => [nameKey(c.code), c])),
  };
}
