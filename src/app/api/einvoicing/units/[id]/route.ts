import { NextResponse, type NextRequest } from "next/server";
import { OTP_RE, renewUnit } from "@/lib/einvoicing/zatca/onboard";
import { logUnit, pendingResponse, sellerOf, unitOr404, zatcaAdminGuard } from "@/lib/einvoicing/zatca/routeGuard";
import { unitView } from "@/lib/einvoicing/zatca/units";
import { ZatcaPending } from "@/lib/einvoicing/zatca/types";

// PATCH one unit (design 8.1, connected panel):
//   { action: "renew", otp }   new key + CSR, renewed certificate; the old one keeps signing until the new one is in hand
//   { action: "disconnect" }   stops submitting for this seller; the certificate itself is revoked in Fatoora
//   { action: "release_test" } sandbox/simulation only: unlocks the invoices whose documents were test documents
// Moving environment is a POST to /api/einvoicing/units with the other environment (a new unit row).

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; otp?: unknown };
  try {
    const found = await unitOr404(g, id);
    if ("error" in found) return found.error;
    const unit = found.unit;
    const seller = sellerOf(g.tenant, unit.seller_key);

    if (body.action === "disconnect") {
      await g.store.updateUnit(id, { status: "disconnected" });
      await logUnit(g, unit, "Disconnected", seller?.name);
      return NextResponse.json({ unit: unitView({ ...unit, status: "disconnected" }) });
    }

    if (body.action === "renew") {
      if (unit.step !== "done") return NextResponse.json({ error: "Connect the unit first." }, { status: 409 });
      if (!seller) return NextResponse.json({ error: "This unit's company entity no longer exists." }, { status: 422 });
      const otp = typeof body.otp === "string" && OTP_RE.test(body.otp.trim()) ? body.otp.trim() : null;
      if (!otp) return NextResponse.json({ error: "Enter the six-digit one-time code from Fatoora.", needsOtp: true }, { status: 422 });
      const r = await renewUnit(g.store, id, { otp, seller, organizationUnit: unit.location });
      if (r.ok) await logUnit(g, unit, "Certificate renewed", seller.name);
      const fresh = await g.store.getUnit(id);
      return NextResponse.json({ ok: r.ok, needsOtp: r.needsOtp, lines: r.lines, error: r.error ?? null, errors: r.errors ?? [], unit: fresh ? unitView(fresh) : null }, { status: r.ok ? 200 : 422 });
    }

    if (body.action === "release_test") {
      if (unit.environment === "production") return NextResponse.json({ error: "Production documents are never released." }, { status: 409 });
      const { data, error } = await g.admin.rpc("einvoice_release_test_documents", { p_tenant: g.tenantId, p_unit: id });
      if (error) return NextResponse.json({ error: "Could not release the test documents." }, { status: 500 });
      await logUnit(g, unit, `Released ${Number(data ?? 0)} test invoice(s)`, seller?.name);
      return NextResponse.json({ released: Number(data ?? 0) });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    if (e instanceof ZatcaPending) return pendingResponse();
    console.error("[zatca] unit change failed", (e as Error).message);
    return NextResponse.json({ error: "Could not change the unit. Try again." }, { status: 500 });
  }
}
