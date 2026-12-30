import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { pendingResponse, zatcaAdminGuard } from "@/lib/einvoicing/zatca/routeGuard";
import { INLINE_TIMEOUT_MS, statusWords } from "@/lib/einvoicing/zatca/server";
import { submitDocument } from "@/lib/einvoicing/zatca/submit";
import { ZatcaPending } from "@/lib/einvoicing/zatca/types";

// POST -> sends one waiting or failed document again now (design 8.2 "Retry now"). The same stored bytes go again, so a
// retry never takes a new counter; a rejected document is corrected on its invoice instead ("Send again").

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  try {
    const doc = /^[0-9a-f-]{36}$/i.test(id) ? await g.store.getDocument(id) : null;
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (doc.status === "rejected") return NextResponse.json({ error: "A rejected invoice is corrected and sent again from the invoice." }, { status: 409 });
    if (doc.status === "cleared" || doc.status === "reported") return NextResponse.json({ status: doc.status });
    const r = await submitDocument(g.store, id, { force: true, timeoutMs: INLINE_TIMEOUT_MS[doc.flow] });
    const { data: inv } = await g.admin.from("invoices").select("ref").eq("id", doc.invoice_id).eq("tenant_id", g.tenantId).maybeSingle();
    if (r.status !== "busy") {
      await logChange(g.admin, {
        tenantId: g.tenantId, objectType: "invoices", objectId: doc.invoice_id, objectLabel: (inv as { ref?: string } | null)?.ref ?? null,
        action: "update", actorId: g.userId, actorEmail: g.email, changes: [{ field: "ZATCA", from: null, to: `Retried: ${statusWords(r)}` }],
      });
    }
    return NextResponse.json({ status: r.status, httpStatus: r.httpStatus, message: r.message ?? null });
  } catch (e) {
    if (e instanceof ZatcaPending) return pendingResponse();
    console.error("[zatca] retry failed", (e as Error).message);
    return NextResponse.json({ error: "Could not send it again. Try later." }, { status: 500 });
  }
}
