import { NextResponse, type NextRequest } from "next/server";
import { guard } from "@/lib/logistics/server";

/** What stock can be issued to: open work orders, or projects. ?kind=work_order|project */
export async function GET(req: NextRequest) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const project = new URL(req.url).searchParams.get("kind") === "project";
  const q = project
    ? ctx.supabase.from("contract_projects").select("id, ref, name").eq("tenant_id", ctx.tenantId).neq("status", "closed")
    : ctx.supabase.from("work_orders").select("id, ref, accounts(name)").eq("tenant_id", ctx.tenantId).in("status", ["scheduled", "in_progress"]);
  const { data } = await q.order("ref", { ascending: false }).limit(200);
  const rows = (data ?? []) as unknown as { id: string; ref: string | null; name?: string; accounts?: { name: string } | null }[];
  return NextResponse.json({ rows: rows.map((r) => ({ id: r.id, label: [r.ref, r.name ?? r.accounts?.name].filter(Boolean).join(" · ") })) });
}
