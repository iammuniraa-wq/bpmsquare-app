import { NextResponse, type NextRequest } from "next/server";
import { bad, financeGuard } from "@/lib/finance/server";
import { loadEntry } from "@/lib/finance/entryServer";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("ledger", "fin_entries");
  if (ctx instanceof NextResponse) return ctx;
  const entry = await loadEntry(ctx.admin, ctx.tenantId, (await params).id);
  return entry ? NextResponse.json(entry) : bad("Not found", 404);
}
