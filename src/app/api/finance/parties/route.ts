import { NextResponse, type NextRequest } from "next/server";
import { financeGuard } from "@/lib/finance/server";

// Pick lists for finance forms: customers, suppliers or contract projects of this workspace, by name.
export async function GET(req: NextRequest) {
  const ctx = await financeGuard("ledger");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const type = url.searchParams.get("type");
  const q = (url.searchParams.get("q") ?? "").replace(/[,()%]/g, " ").trim().slice(0, 60);
  const table = type === "supplier" ? "suppliers" : type === "project" ? "contract_projects" : type === "account" ? "accounts" : null;
  if (!table) return NextResponse.json({ rows: [] });
  let query = admin.from(table).select("id, name").eq("tenant_id", tenantId).order("name").limit(20);
  if (q) query = query.ilike("name", `%${q}%`);
  const { data } = await query;
  return NextResponse.json({ rows: data ?? [] });
}
