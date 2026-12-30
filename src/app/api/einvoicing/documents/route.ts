import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { zatcaAdminGuard } from "@/lib/einvoicing/zatca/routeGuard";
import { DOCUMENTS } from "@/lib/einvoicing/zatca/supabaseStore";
import { plainReasons } from "@/lib/einvoicing/zatca/messages";
import type { DocumentRow } from "@/lib/einvoicing/zatca/types";

// GET ?state=waiting|rejected|failed|all&page=0 -> the ZATCA queue (design 8.2): one row per document, newest first.
// Never the XML or the snapshot; a row links to its invoice.

export const dynamic = "force-dynamic";

const PAGE = 25;
const STATES: Record<string, string[]> = {
  waiting: ["prepared", "submitted"],
  rejected: ["rejected"],
  failed: ["failed"],
  all: ["prepared", "submitted", "cleared", "reported", "rejected", "failed"],
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const state = STATES[req.nextUrl.searchParams.get("state") ?? "waiting"] ? (req.nextUrl.searchParams.get("state") ?? "waiting") : "waiting";
  const page = Math.max(0, Math.min(400, Number(req.nextUrl.searchParams.get("page")) || 0));
  let q = g.admin.from(DOCUMENTS)
    .select("id, invoice_id, unit_id, environment, doc_type, flow, icv, status, http_status, warnings, errors, attempts, next_attempt_at, deadline_at, superseded_by, submitted_at, accepted_at, created_at", { count: "exact" })
    .eq("tenant_id", g.tenantId).in("status", STATES[state]).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
  if (state === "rejected") q = q.is("superseded_by", null);
  const { data, error, count } = await q;
  if (error) {
    if (isSchemaPending(error)) return NextResponse.json({ rows: [], total: 0, needsDatabaseUpdate: true });
    return NextResponse.json({ error: "Could not read the queue." }, { status: 500 });
  }
  const docs = (data ?? []) as unknown as DocumentRow[];
  const ids = [...new Set(docs.map((d) => d.invoice_id))];
  const refs = new Map<string, string>();
  if (ids.length) {
    const { data: invs } = await g.admin.from("invoices").select("id, ref").eq("tenant_id", g.tenantId).in("id", ids);
    for (const i of (invs ?? []) as { id: string; ref: string }[]) refs.set(i.id, i.ref);
  }
  const counts: Record<string, number> = {};
  for (const s of ["waiting", "rejected", "failed"]) {
    let c = g.admin.from(DOCUMENTS).select("id", { count: "exact", head: true }).eq("tenant_id", g.tenantId).in("status", STATES[s]);
    if (s === "rejected") c = c.is("superseded_by", null);
    counts[s] = (await c).count ?? 0;
  }
  return NextResponse.json({
    total: count ?? 0, page, pageSize: PAGE, counts,
    rows: docs.map((d) => ({
      id: d.id, invoice_id: d.invoice_id, invoice_ref: refs.get(d.invoice_id) ?? null, environment: d.environment, doc_type: d.doc_type,
      flow: d.flow, icv: d.icv, status: d.status, http_status: d.http_status, attempts: d.attempts, next_attempt_at: d.next_attempt_at,
      deadline_at: d.deadline_at, since: d.submitted_at ?? d.created_at, accepted_at: d.accepted_at,
      reasons: plainReasons(d.errors ?? []).map((r) => r.text), warnings: (d.warnings ?? []).map((w) => w.code ?? w.message),
    })),
  });
}
